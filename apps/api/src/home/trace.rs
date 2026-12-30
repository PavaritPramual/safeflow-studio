//! Project recorded simulator facts only. Core owns identity and canonicalization.
use super::{Decision, Entry, Execution, HomeCommand, HomeState, RunHistory, WindowEvent};
use automata_core::{Outcome, evidence as core};
use serde::Serialize;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Trace {
    trace_schema: &'static str,
    trace_digest: String,
}

fn snapshot(state: HomeState) -> core::Snapshot {
    core::Snapshot {
        window_open: state.window_open,
        ac_on: state.ac_on,
        fan_on: state.fan_on,
    }
}

impl RunHistory {
    pub(crate) fn with_trace(mut self) -> Self {
        if let Some(hash) = self.binding.as_ref().and_then(|b| b.semantic_hash) {
            self.trace = self.project_trace(hash);
            if self.trace.is_none() {
                eprintln!("Pilot trace unavailable for recorded history");
            }
        }
        self
    }

    fn project_trace(&self, hash: &str) -> Option<Trace> {
        if hash != core::pilot_semantic_hash().ok()? {
            return None;
        }
        let mut steps = Vec::with_capacity(self.entries.len());
        let mut previous = self.initial_state;
        let mut last_tick = 0;
        for entry in &self.entries {
            let (sequence, before, after, facts, action) = match entry {
                Entry::Event(e) => (
                    e.sequence,
                    e.state_before,
                    e.state_after,
                    e.evidence.as_ref()?,
                    core::Action::Event {
                        event: match e.event {
                            WindowEvent::Open => core::WindowEvent::Open,
                            WindowEvent::Close => core::WindowEvent::Close,
                        },
                    },
                ),
                Entry::Command(c) => {
                    if c.run_id != self.run_id {
                        return None;
                    }
                    let facts = c.evidence.as_ref()?;
                    let action = core::Action::Command {
                        command: match c.command {
                            HomeCommand::AcOff => core::Command::AcOff,
                            HomeCommand::FanOn => core::Command::FanOn,
                        },
                        outcome: match c.decision {
                            Decision::Allow { .. } => Outcome::Allow,
                            Decision::Deny { .. } => Outcome::Deny,
                            Decision::Invalid { .. } => Outcome::Invalid,
                        },
                        execution: match c.execution {
                            Execution::Skipped => core::Execution::Skipped,
                            Execution::Applied => core::Execution::Applied,
                            Execution::PredictionMismatch => core::Execution::PredictionMismatch,
                        },
                        attempt_count: facts.attempt_count as u64,
                    };
                    (c.sequence, c.state_before, c.state_after, facts, action)
                }
            };
            if sequence != steps.len() + 1
                || facts.evaluated_at < last_tick
                || facts.evaluated_at != before.time_ms
                || facts.attempt_count != facts.attempts.len()
                || before.devices() != previous.devices()
            {
                return None;
            }
            steps.push(core::TraceStep {
                sequence: sequence as u64,
                evaluated_at: facts.evaluated_at,
                state_before: snapshot(before),
                state_after: snapshot(after),
                action,
            });
            previous = after;
            last_tick = facts.evaluated_at;
        }
        Some(Trace {
            trace_schema: core::TRACE_SCHEMA,
            trace_digest: core::pilot_trace_digest(&steps)
                .inspect_err(|issue| eprintln!("Pilot trace rejected: {issue:?}"))
                .ok()?,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::home::{RequestIds, ResetRequest, Simulator};

    #[test]
    fn inconsistent_or_incomplete_steps_cannot_get_a_digest() {
        let hash = core::pilot_semantic_hash().unwrap();
        let mut sim = Simulator::new(0, Some(hash));
        let request = ResetRequest::Tracked {
            expected_run_id: sim.current.history.run_id.clone(),
            reset_token: "reset".into(),
            require_request_ids: true,
        };
        assert!(sim.reset(request, || 0).is_ok());
        let ids = RequestIds {
            expected_run_id: sim.current.history.run_id.clone(),
            request_id: "open".into(),
        };
        sim.apply_event(WindowEvent::Open, (1, 2), Some(ids))
            .unwrap();
        let original = sim.current.history;
        assert!(original.project_trace(hash).is_some());
        assert!(original.project_trace("other").is_none());
        for case in ["order", "time", "state", "count", "missing"] {
            let mut history = original.clone();
            let Entry::Event(event) = &mut history.entries[0] else {
                unreachable!()
            };
            match case {
                "order" => event.sequence = 2,
                "time" => event.state_before.time_ms = 1,
                "state" => event.state_before.window_open = true,
                "count" => event.evidence.as_mut().unwrap().attempt_count = 1,
                _ => event.evidence = None,
            }
            assert!(history.with_trace().trace.is_none(), "{case}");
        }
    }
}
