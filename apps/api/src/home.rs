use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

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

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum WindowEvent {
    #[serde(rename = "window.open")]
    Open,
    #[serde(rename = "window.close")]
    Close,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct EventEntry {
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
    observed_state: DeviceState,
    pub execution: Execution,
    #[serde(flatten)]
    pub decision: Decision,
}

#[derive(Clone, Serialize)]
#[serde(untagged)]
enum Entry {
    Event(EventEntry),
    Command(Box<CommandEntry>),
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunHistory {
    run_id: String,
    initial_state: HomeState,
    entries: Vec<Entry>,
    halted: bool,
}

#[derive(Debug)]
pub enum WriteError {
    Halted,
    MissingIds,
    StaleRun,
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
    require_request_ids: bool,
    request_index: HashMap<String, usize>,
}

impl Run {
    fn previous(&self, ids: Option<&RequestIds>) -> Result<Option<&Entry>, WriteError> {
        if let Some(ids) = ids {
            if ids.expected_run_id != self.history.run_id {
                return Err(WriteError::StaleRun);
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

    fn snapshot(&self, now_ms: u64) -> HomeState {
        HomeState {
            time_ms: now_ms
                .saturating_sub(self.started_at_ms)
                .max(self.state.time_ms),
            ..self.state
        }
    }

    // Device effects are independent of policy and the Core prediction.
    fn execute(&mut self, command: HomeCommand, now_ms: u64) {
        match command {
            HomeCommand::AcOff if self.state.ac_on => {
                self.state.ac_on = false;
                self.ac_off_at_ms = Some(now_ms);
            }
            HomeCommand::FanOn if !self.state.fan_on => self.state.fan_on = true,
            _ => return,
        }
        self.state.time_ms = now_ms;
    }

    fn new(started_at_ms: u64, require_request_ids: bool) -> Self {
        Self {
            started_at_ms,
            ac_off_at_ms: None,
            require_request_ids,
            request_index: HashMap::new(),
            state: HomeState::INITIAL,
            history: RunHistory {
                run_id: Uuid::new_v4().to_string(),
                initial_state: HomeState::INITIAL,
                entries: Vec::new(),
                halted: false,
            },
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reset {
    run_id: String,
    state: HomeState,
}

pub struct Simulator {
    current: Run,
    completed: HashMap<String, RunHistory>,
}

impl Simulator {
    pub fn new(now_ms: u64) -> Self {
        Self {
            current: Run::new(now_ms, false),
            completed: HashMap::new(),
        }
    }

    pub fn state(&self) -> HomeState {
        self.current.state
    }

    pub fn reset(&mut self, now_ms: u64, require_request_ids: bool) -> Reset {
        let previous =
            std::mem::replace(&mut self.current, Run::new(now_ms, require_request_ids)).history;
        self.completed.insert(previous.run_id.clone(), previous);
        Reset {
            run_id: self.current.history.run_id.clone(),
            state: self.current.state,
        }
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
        now_ms: u64,
        ids: Option<RequestIds>,
    ) -> Result<HomeState, WriteError> {
        let run = &mut self.current;
        if let Some(entry) = run.previous(ids.as_ref())? {
            return match entry {
                Entry::Event(old) if old.event == event => Ok(old.state_after),
                _ => Err(WriteError::ReusedId),
            };
        }
        let state_before = run.snapshot(now_ms);
        let state_after = HomeState {
            window_open: matches!(event, WindowEvent::Open),
            ..state_before
        };
        run.record(Entry::Event(EventEntry {
            request_id: ids.map(|ids| ids.request_id),
            sequence: run.history.entries.len() + 1,
            source: "external-event",
            event,
            state_before,
            state_after,
        }));
        run.state = state_after;
        Ok(state_after)
    }

    pub fn submit_command(
        &mut self,
        command: HomeCommand,
        now_ms: u64,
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
        let state_before = run.snapshot(now_ms);
        let decision = decide(DecisionRequest {
            model: HOME_MODEL,
            rules: HOME_RULES,
            command,
            time_ms: state_before.time_ms,
            state: state_before.devices(),
            clocks: Clocks {
                ac_rest_ms: run.ac_off_at_ms.map(|off| state_before.time_ms - off),
            },
        });
        let predicted_state = match &decision {
            Decision::Allow { next_state, .. } => {
                run.execute(command, state_before.time_ms);
                Some(*next_state)
            }
            _ => None,
        };
        let observed_state = run.state.devices();
        let execution = match predicted_state {
            None => Execution::Skipped,
            Some(predicted) if predicted == observed_state => Execution::Applied,
            Some(_) => {
                run.history.halted = true;
                Execution::PredictionMismatch
            }
        };
        let entry = CommandEntry {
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
