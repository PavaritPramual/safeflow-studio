//! Run-relative millisecond evidence for the two-command simulator.
//! Its device write and readback are synchronous at the evaluation tick.
//! Delayed application and sub-ms observations belong to the offline fixtures.
use super::{Decision, Execution, HomeCommand, HomeState, Run, WriteError};
use serde::Serialize;

// Both readings come from the server: after parsing, then under the simulator lock.
pub(crate) type StepTime = (u64, u64);

pub(super) struct Step {
    pub before: HomeState,
    received_at: u64,
    clock_before: ClockHistory,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Attempt {
    ordinal: usize,
    target: &'static str,
    command: HomeCommand,
    sent_at: u64,
    acknowledgment: &'static str,
    changed: bool,
}

impl Attempt {
    pub(super) fn new(command: HomeCommand, ordinal: usize, sent_at: u64, changed: bool) -> Self {
        let target = match command {
            HomeCommand::AcOff => "ac",
            HomeCommand::FanOn => "fan",
        };
        Self {
            ordinal,
            target,
            command,
            sent_at,
            acknowledgment: "accepted",
            changed,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClockHistory {
    has_observed_off_history: bool,
    last_off_observed_ms: Option<u64>,
    has_model_reset: bool,
    model_reset_at_ms: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Evidence {
    received_at: u64,
    pub(super) evaluated_at: u64,
    changed_at: Option<u64>,
    observed_at: Option<u64>,
    last_processed_at: u64,
    last_state_write_at: u64,
    last_change_at: Option<u64>,
    clock_before: ClockHistory,
    clock_after: ClockHistory,
    pub(super) attempt_count: usize,
    pub(super) attempts: Vec<Attempt>,
    #[serde(flatten)]
    command_evidence: Option<CommandEvidence>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CommandEvidence {
    read_status: &'static str,
    evaluated_transition_id: Option<String>,
    applied_transition_id: Option<String>,
    proposed_reset: Vec<String>,
    confirmed_reset: Vec<String>,
    reset_consistency: bool,
    run_status: &'static str,
    failure_reason: Option<&'static str>,
}

impl Run {
    fn clock_history(&self) -> ClockHistory {
        ClockHistory {
            has_observed_off_history: self.ac_off_at_ms.is_some(),
            last_off_observed_ms: self.ac_off_at_ms,
            has_model_reset: self.model_reset_at_ms.is_some(),
            model_reset_at_ms: self.model_reset_at_ms,
        }
    }

    // Only new, admitted inputs reach this point. Replays never advance the clock.
    pub(super) fn begin_step(
        &mut self,
        (received, evaluated): StepTime,
    ) -> Result<Step, WriteError> {
        let received_at = received
            .checked_sub(self.started_at_ms)
            .ok_or(WriteError::TimeRegression)?;
        let time_ms = evaluated
            .checked_sub(self.started_at_ms)
            .ok_or(WriteError::TimeRegression)?;
        if time_ms < self.last_processed_at || time_ms < received_at {
            return Err(WriteError::TimeRegression);
        }
        if self.history.binding.is_some() && self.model_reset_at_ms != self.ac_off_at_ms {
            self.history.halted = true;
            return Err(WriteError::ResetDivergence);
        }
        Ok(Step {
            received_at,
            clock_before: self.clock_history(),
            before: HomeState {
                time_ms,
                ..self.state
            },
        })
    }

    pub(super) fn finish_step(
        &mut self,
        step: Step,
        attempts: Vec<Attempt>,
        command: Option<(&Decision, Execution)>,
    ) -> Option<Evidence> {
        let now = step.before.time_ms;
        self.last_processed_at = now;
        let changed_at = (step.before.devices() != self.state.devices()).then_some(now);
        if changed_at.is_some() {
            self.last_change_at = changed_at;
        }
        // Keep v1 responses intact while applying monotonic checks to both modes.
        self.history.binding.as_ref()?;
        let observed_at = (command.is_none() || !attempts.is_empty()).then_some(now);
        let command_evidence = command.map(|(decision, execution)| {
            let (evaluated_transition_id, proposed_reset) = match decision {
                Decision::Allow {
                    transition_id,
                    reset,
                    ..
                } => (Some(transition_id.clone()), reset.clone()),
                Decision::Deny { transition_id, .. } | Decision::Invalid { transition_id, .. } => {
                    (transition_id.clone(), vec![])
                }
            };
            let mut confirmed_reset = vec![];
            let applied = execution == Execution::Applied;
            if applied
                && step.before.ac_on
                && !self.state.ac_on
                && proposed_reset.as_slice() == ["acRestMs"]
            {
                self.model_reset_at_ms = changed_at;
                confirmed_reset = proposed_reset.clone();
            }
            let divergence =
                matches!(decision, Decision::Allow { .. }) && execution == Execution::Skipped;
            let failure_reason = if divergence {
                Some("RESET_DIVERGENCE")
            } else if execution == Execution::PredictionMismatch {
                Some("PREDICTION_MISMATCH")
            } else {
                None
            };
            CommandEvidence {
                read_status: if observed_at.is_some() {
                    "observed"
                } else {
                    "notRead"
                },
                applied_transition_id: if applied {
                    evaluated_transition_id.clone()
                } else {
                    None
                },
                evaluated_transition_id,
                reset_consistency: !divergence && self.model_reset_at_ms == self.ac_off_at_ms,
                proposed_reset,
                confirmed_reset,
                run_status: if self.history.halted {
                    "halted"
                } else {
                    "running"
                },
                failure_reason,
            }
        });
        Some(Evidence {
            received_at: step.received_at,
            evaluated_at: now,
            changed_at,
            observed_at,
            last_processed_at: self.last_processed_at,
            last_state_write_at: self.state.time_ms,
            last_change_at: self.last_change_at,
            clock_before: step.clock_before,
            clock_after: self.clock_history(),
            attempt_count: attempts.len(),
            attempts,
            command_evidence,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_log_counts_a_second_dispatch_even_if_the_bits_do_not_change() {
        let mut run = Run::new(0, true);
        let mut attempts = vec![];
        run.execute(HomeCommand::FanOn, 25, &mut attempts);
        run.execute(HomeCommand::FanOn, 25, &mut attempts);
        assert_eq!(attempts.len(), 2);
        assert!(attempts[0].changed);
        assert_eq!(attempts[1].ordinal, 2);
        assert!(!attempts[1].changed);
    }
}
