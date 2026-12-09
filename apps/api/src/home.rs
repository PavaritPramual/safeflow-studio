use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::decision::{
    Decision, DecisionRequest, DeviceState, HOME_MODEL, HOME_RULES, HomeCommand, Reference,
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
}

#[derive(Clone, Copy, Serialize, Deserialize)]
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
    source: &'static str,
    event: WindowEvent,
    state_before: HomeState,
    state_after: HomeState,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandEntry {
    run_id: String,
    sequence: usize,
    source: &'static str,
    model: Reference,
    rules: &'static [Reference],
    command: HomeCommand,
    state_before: HomeState,
    state_after: HomeState,
    #[serde(flatten)]
    pub decision: Decision,
}

#[derive(Clone, Serialize)]
#[serde(untagged)]
enum Entry {
    Event(EventEntry),
    Command(CommandEntry),
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunHistory {
    run_id: String,
    initial_state: HomeState,
    entries: Vec<Entry>,
}

struct Run {
    started_at_ms: u64,
    state: HomeState,
    history: RunHistory,
}

impl Run {
    fn snapshot(&self, now_ms: u64) -> HomeState {
        HomeState {
            time_ms: now_ms
                .saturating_sub(self.started_at_ms)
                .max(self.state.time_ms),
            ..self.state
        }
    }

    fn new(started_at_ms: u64) -> Self {
        Self {
            started_at_ms,
            state: HomeState::INITIAL,
            history: RunHistory {
                run_id: Uuid::new_v4().to_string(),
                initial_state: HomeState::INITIAL,
                entries: Vec::new(),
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
            current: Run::new(now_ms),
            completed: HashMap::new(),
        }
    }

    pub fn state(&self) -> HomeState {
        self.current.state
    }

    pub fn reset(&mut self, now_ms: u64) -> Reset {
        let previous = std::mem::replace(&mut self.current, Run::new(now_ms)).history;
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

    pub fn apply_event(&mut self, event: WindowEvent, now_ms: u64) -> HomeState {
        let run = &mut self.current;
        let state_before = run.snapshot(now_ms);
        let state_after = HomeState {
            window_open: matches!(event, WindowEvent::Open),
            ..state_before
        };
        run.history.entries.push(Entry::Event(EventEntry {
            sequence: run.history.entries.len() + 1,
            source: "external-event",
            event,
            state_before,
            state_after,
        }));
        run.state = state_after;
        state_after
    }

    pub fn submit_command(
        &mut self,
        command: HomeCommand,
        now_ms: u64,
        decide: &dyn Fn(DecisionRequest) -> Decision,
    ) -> CommandEntry {
        let run = &mut self.current;
        let state_before = run.snapshot(now_ms);
        let decision = decide(DecisionRequest {
            model: HOME_MODEL,
            rules: HOME_RULES,
            command,
            time_ms: state_before.time_ms,
            state: DeviceState {
                window_open: state_before.window_open,
                ac_on: state_before.ac_on,
                fan_on: state_before.fan_on,
            },
        });
        if let Decision::Allow { next_state, .. } = &decision {
            run.state = HomeState {
                window_open: next_state.window_open,
                ac_on: next_state.ac_on,
                fan_on: next_state.fan_on,
                time_ms: state_before.time_ms,
            };
        }
        let entry = CommandEntry {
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
        run.history.entries.push(Entry::Command(entry.clone()));
        entry
    }
}
