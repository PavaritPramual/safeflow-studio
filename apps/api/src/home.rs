use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub mod controlled;
#[cfg(any(test, feature = "p2-live-test"))]
pub mod live;
mod reset;
mod timing;
mod trace;
pub(crate) use reset::{ResetError, ResetRequest, Snapshot};
use reset::{ResetRecord, RunBinding};
use timing::{Attempt, Evidence, StepTime};

use crate::decision::{
    Clocks, Decision, DecisionRequest, DeviceState, HOME_MODEL, HOME_RULES, HomeCommand, Reference,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HomeState {
    window_open: bool,
    ac_on: bool,
    fan_on: bool,
    time_ms: u64,
}

impl HomeState {
    const INITIAL: Self = Self {
        window_open: false,
        ac_on: true,
        fan_on: false,
        time_ms: 0,
    };

    fn devices(self) -> DeviceState {
        DeviceState {
            window_open: self.window_open,
            ac_on: self.ac_on,
            fan_on: self.fan_on,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum WindowEvent {
    #[serde(rename = "window.open")]
    Open,
    #[serde(rename = "window.close")]
    Close,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EventEntry {
    #[serde(flatten)]
    evidence: Option<Evidence>,
    sequence: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    request_id: Option<String>,
    source: &'static str,
    event: WindowEvent,
    state_before: HomeState,
    state_after: HomeState,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Execution {
    Skipped,
    Applied,
    PredictionMismatch,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandEntry {
    #[serde(flatten)]
    evidence: Option<Evidence>,
    run_id: String,
    sequence: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    request_id: Option<String>,
    source: &'static str,
    model: Reference,
    rules: &'static [Reference],
    command: HomeCommand,
    state_before: HomeState,
    state_after: HomeState,
    #[serde(skip_serializing_if = "Option::is_none")]
    predicted_state: Option<DeviceState>,
    observed_state: Option<DeviceState>,
    pub execution: Execution,
    #[serde(flatten)]
    pub decision: Decision,
}

#[derive(Clone, Serialize)]
#[serde(untagged)]
enum Entry {
    Event(Box<EventEntry>),
    Command(Box<CommandEntry>),
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunHistory {
    #[serde(flatten)]
    trace: Option<trace::Trace>,
    run_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    binding: Option<RunBinding>,
    initial_state: HomeState,
    entries: Vec<Entry>,
    halted: bool,
}

#[derive(Debug)]
pub enum WriteError {
    ResetDivergence,
    TimeRegression,
    Halted,
    MissingIds,
    StaleRun,
    StaleTrackedRun,
    ReusedId,
}

pub struct RequestIds {
    pub expected_run_id: String,
    pub request_id: String,
}

struct Run {
    started_at_ms: u64,
    state: HomeState,
    history: RunHistory,
    ac_off_at_ms: Option<u64>,
    model_reset_at_ms: Option<u64>,
    last_processed_at: u64,
    last_change_at: Option<u64>,
    require_request_ids: bool,
    request_index: HashMap<String, usize>,
}

impl Run {
    fn previous(&self, ids: Option<&RequestIds>) -> Result<Option<&Entry>, WriteError> {
        if let Some(ids) = ids {
            if ids.expected_run_id != self.history.run_id {
                return Err(if self.history.binding.is_some() {
                    WriteError::StaleTrackedRun
                } else {
                    WriteError::StaleRun
                });
            }
            // A retry can recover the original response even if it halted this run.
            if let Some(index) = self.request_index.get(&ids.request_id) {
                return Ok(Some(&self.history.entries[*index]));
            }
        } else if self.require_request_ids {
            return Err(WriteError::MissingIds);
        }
        if self.history.halted {
            return Err(WriteError::Halted);
        }
        Ok(None)
    }

    fn record(&mut self, entry: Entry) {
        let id = match &entry {
            Entry::Event(event) => &event.request_id,
            Entry::Command(command) => &command.request_id,
        };
        if let Some(id) = id {
            self.request_index
                .insert(id.clone(), self.history.entries.len());
        }
        self.history.entries.push(entry);
    }

    // Device effects are independent of policy and the Core prediction.
    fn execute(&mut self, command: HomeCommand, now_ms: u64, attempts: &mut Vec<Attempt>) {
        let before = self.state.devices();
        match command {
            HomeCommand::AcOff if self.state.ac_on => {
                self.state.ac_on = false;
                self.ac_off_at_ms = Some(now_ms);
            }
            HomeCommand::FanOn if !self.state.fan_on => self.state.fan_on = true,
            _ => (),
        }
        let changed = self.state.devices() != before;
        if changed {
            self.state.time_ms = now_ms;
        }
        attempts.push(Attempt::new(command, attempts.len() + 1, now_ms, changed));
    }

    fn new(started_at_ms: u64, require_request_ids: bool) -> Self {
        Self {
            started_at_ms,
            ac_off_at_ms: None,
            model_reset_at_ms: None,
            last_processed_at: 0,
            last_change_at: None,
            require_request_ids,
            request_index: HashMap::new(),
            state: HomeState::INITIAL,
            history: RunHistory {
                trace: None,
                run_id: Uuid::new_v4().to_string(),
                binding: None,
                initial_state: HomeState::INITIAL,
                entries: Vec::new(),
                halted: false,
            },
        }
    }
}

pub struct Simulator {
    pilot_hash: Option<&'static str>,
    current: Run,
    completed: HashMap<String, RunHistory>,
    resets: HashMap<String, ResetRecord>,
}

impl Simulator {
    pub fn new(now_ms: u64, pilot_hash: Option<&'static str>) -> Self {
        Self {
            pilot_hash,
            current: Run::new(now_ms, false),
            completed: HashMap::new(),
            resets: HashMap::new(),
        }
    }

    pub fn state(&self) -> HomeState {
        self.current.state
    }

    pub fn history(&self, run_id: &str) -> Option<RunHistory> {
        if self.current.history.run_id == run_id {
            return Some(self.current.history.clone());
        }
        self.completed.get(run_id).cloned()
    }

    pub fn apply_event(
        &mut self,
        event: WindowEvent,
        times: StepTime,
        ids: Option<RequestIds>,
    ) -> Result<HomeState, WriteError> {
        let run = &mut self.current;
        if let Some(entry) = run.previous(ids.as_ref())? {
            return match entry {
                Entry::Event(old) if old.event == event => Ok(old.state_after),
                _ => Err(WriteError::ReusedId),
            };
        }
        let step = run.begin_step(times)?;
        let state_before = step.before;
        let state_after = HomeState {
            window_open: matches!(event, WindowEvent::Open),
            ..state_before
        };
        run.state = state_after;
        let evidence = run.finish_step(step, Vec::new(), None);
        run.record(Entry::Event(Box::new(EventEntry {
            evidence,
            request_id: ids.map(|ids| ids.request_id),
            sequence: run.history.entries.len() + 1,
            source: "external-event",
            event,
            state_before,
            state_after,
        })));
        Ok(state_after)
    }

    pub fn submit_command(
        &mut self,
        command: HomeCommand,
        times: StepTime,
        ids: Option<RequestIds>,
        decide: &dyn Fn(DecisionRequest) -> Decision,
    ) -> Result<CommandEntry, WriteError> {
        let run = &mut self.current;
        if let Some(entry) = run.previous(ids.as_ref())? {
            return match entry {
                Entry::Command(old) if old.command == command => Ok(old.as_ref().clone()),
                _ => Err(WriteError::ReusedId),
            };
        }
        let step = run.begin_step(times)?;
        let state_before = step.before;
        let tracked = run.history.binding.is_some();
        let rest_start = if tracked {
            run.model_reset_at_ms
        } else {
            run.ac_off_at_ms
        };
        let decision = decide(DecisionRequest {
            model: HOME_MODEL,
            rules: HOME_RULES,
            command,
            time_ms: state_before.time_ms,
            state: state_before.devices(),
            clocks: Clocks {
                ac_rest_ms: rest_start.map(|off| state_before.time_ms - off),
            },
        });
        let mut attempts = Vec::new();
        let predicted_state = match &decision {
            Decision::Allow {
                next_state, reset, ..
            } => {
                let valid_reset = match command {
                    HomeCommand::AcOff => {
                        state_before.ac_on && !next_state.ac_on && reset.as_slice() == ["acRestMs"]
                    }
                    HomeCommand::FanOn => reset.is_empty(),
                };
                if tracked && !valid_reset {
                    run.history.halted = true;
                } else {
                    run.execute(command, state_before.time_ms, &mut attempts);
                }
                Some(*next_state)
            }
            _ => None,
        };
        let observed_state = (!tracked || !attempts.is_empty()).then(|| run.state.devices());
        let execution = match (predicted_state, observed_state) {
            (None, _) | (_, None) => Execution::Skipped,
            (Some(predicted), Some(actual)) if predicted == actual => Execution::Applied,
            (Some(_), Some(_)) => {
                run.history.halted = true;
                Execution::PredictionMismatch
            }
        };
        let evidence = run.finish_step(step, attempts, Some((&decision, execution)));
        let entry = CommandEntry {
            evidence,
            request_id: ids.map(|ids| ids.request_id),
            predicted_state,
            observed_state,
            execution,
            run_id: run.history.run_id.clone(),
            sequence: run.history.entries.len() + 1,
            source: "controlled-command",
            model: HOME_MODEL,
            rules: HOME_RULES,
            command,
            state_before,
            state_after: run.state,
            decision,
        };
        run.record(Entry::Command(Box::new(entry.clone())));
        Ok(entry)
    }
}
