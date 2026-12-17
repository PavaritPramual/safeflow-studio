//! The pilot's device names and policy live here, outside the evaluator.
use crate::{Location, Model, PolicyProfile, Reference, Rule, State, Transition};

pub fn state(window_open: bool, ac_on: bool, fan_on: bool) -> State {
    State::from([
        ("windowOpen".into(), window_open),
        ("acOn".into(), ac_on),
        ("fanOn".into(), fan_on),
    ])
}

/// Kept independent of the model being checked, including its list of rules.
pub fn policy() -> PolicyProfile {
    PolicyProfile {
        model: Reference::new("smart-home", 1),
        required_rules: vec![Reference::new("window-ac", 1)],
    }
}

pub fn model() -> Model {
    Model {
        reference: Reference::new("smart-home", 1),
        initial_state: state(false, true, false),
        locations: vec![
            Location::new("window-closed", "windowOpen", false),
            Location::new("window-open", "windowOpen", true),
            Location::new("ac-off", "acOn", false),
            Location::new("ac-on", "acOn", true),
            Location::new("fan-off", "fanOn", false),
            Location::new("fan-on", "fanOn", true),
        ],
        clocks: vec!["acRestMs".into()],
        transitions: vec![
            Transition {
                id: "switch-ac-off".into(),
                event: "ac.off".into(),
                source_id: "ac-on".into(),
                target_id: "ac-off".into(),
                guard: vec![],
                update: State::from([("acOn".into(), false)]),
                reset: vec!["acRestMs".into()],
            },
            Transition {
                id: "switch-fan-on".into(),
                event: "fan.on".into(),
                source_id: "fan-off".into(),
                target_id: "fan-on".into(),
                guard: vec![],
                update: State::from([("fanOn".into(), true)]),
                reset: vec![],
            },
        ],
        rules: vec![Rule {
            reference: Reference::new("window-ac", 1),
            forbidden: State::from([("windowOpen".into(), true), ("acOn".into(), true)]),
            reason: "The AC would be running with the window open.".into(),
            recovery_reason: "Turning off the AC restores the window-AC rule.".into(),
        }],
    }
}
