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

use crate::Issue;
use std::collections::BTreeSet;

pub(crate) const SCHEMA: &str = "safeflow.model/0.3-draft.1";
pub(crate) const BASE_PROFILE: &str = "home-base";
pub(crate) const DECISION_ORDER: [&str; 6] = [
    "integrity",
    "source",
    "boolean",
    "history",
    "clock",
    "postState",
];

// Canonical order of the trusted registry. Events never authorize command edges.
type Binding = (&'static str, &'static str, &'static str, bool);
const BINDINGS: [Binding; 5] = [
    ("window.open", "window", "windowOpen", true),
    ("window.close", "window", "windowOpen", false),
    ("ac.off", "ac", "acOn", false),
    ("fan.on", "fan", "fanOn", true),
    ("ac.on", "ac", "acOn", true),
];

pub(crate) fn bindings(timed: bool) -> &'static [Binding] {
    if timed { &BINDINGS } else { &BINDINGS[..4] }
}

pub(crate) fn binding_kind(device: &str) -> &'static str {
    if device == "window" {
        "external"
    } else {
        "command"
    }
}

pub(crate) fn check_id<'a>(
    id: &'a str,
    seen: &mut BTreeSet<&'a str>,
    path: String,
) -> Result<(), Issue> {
    if id.len() > 64
        || !id.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return Err(Issue::new("INVALID_ID", path, id));
    }
    if !seen.insert(id) {
        return Err(Issue::new("DUPLICATE_ID", path, id));
    }
    Ok(())
}

/// Offline admission against the independent home registry, before publishing a model.
/// The timed fixture is for tests only. It never expands the v1 command set.
pub fn validate_candidate(m: &Model, timed_fixture: bool) -> Result<(), Issue> {
    let id = &m.reference.id;
    let fail = |code, path| Issue::new(code, path, id);
    check_id(id, &mut BTreeSet::new(), "/definition/model/id".into())?;
    if m.reference.version == 0 {
        return Err(fail("NUMBER_OUT_OF_RANGE", "/definition/model/revision"));
    }
    let initial = state(false, true, false);
    for (device, field) in [("window", "windowOpen"), ("ac", "acOn"), ("fan", "fanOn")] {
        if initial.get(field) != m.initial_state.get(field) {
            return Err(Issue::new(
                "INITIAL_MISMATCH",
                format!("/definition/initial/{field}"),
                device,
            ));
        }
    }
    if initial != m.initial_state {
        return Err(fail("INITIAL_MISMATCH", "/definition/initial"));
    }
    let mut seen = BTreeSet::new();
    for (i, l) in m.locations.iter().enumerate() {
        check_id(&l.id, &mut seen, format!("/definition/locations/{i}/id"))?;
        if !initial.contains_key(&l.field)
            || m.locations[..i]
                .iter()
                .any(|x| x.field == l.field && x.value == l.value)
        {
            return Err(Issue::new(
                "INVALID_LOCATION",
                format!("/definition/locations/{i}"),
                &l.id,
            ));
        }
    }
    if m.locations.len() != 6 {
        return Err(fail("MISSING_LOCATION", "/definition/locations"));
    }
    if m.rules.len() != 1 {
        return Err(fail("RULE_SET_MISMATCH", "/definition/rules"));
    }
    let rule = &m.rules[0];
    if rule.reference != Reference::new("window-ac", 1) {
        return Err(Issue::new(
            "RULE_VERSION_MISMATCH",
            "/definition/rules/0",
            &rule.reference.id,
        ));
    }
    let predicate = State::from([("windowOpen".into(), true), ("acOn".into(), true)]);
    for k in predicate.keys().chain(rule.forbidden.keys()) {
        if predicate.get(k) != rule.forbidden.get(k) {
            let key = k.replace('~', "~0").replace('/', "~1");
            return Err(Issue::new(
                "RULE_CONTENT_MISMATCH",
                format!("/definition/rules/0/forbidden/{key}"),
                &rule.reference.id,
            ));
        }
    }
    let mut ids = BTreeSet::new();
    for (i, t) in m.transitions.iter().enumerate() {
        check_id(&t.id, &mut ids, format!("/definition/transitions/{i}/id"))?;
    }
    m.validate_edges()?;
    if m.clocks != ["acRestMs"] {
        return Err(fail("INVALID_CLOCK", "/definition/clocks"));
    }
    let commands = &bindings(timed_fixture)[2..];
    let mut mismatch: Option<Issue> = None;
    for (i, t) in m.transitions.iter().enumerate() {
        if !commands.iter().any(|&(event, _, field, value)| {
            event == t.event && t.update.get(field) == Some(&value)
        }) {
            let path = format!("/definition/transitions/{i}/event");
            if let Some(first) = &mut mismatch {
                first.related_paths.push(path);
            } else {
                mismatch = Some(Issue::new("BINDING_MISMATCH", path, &t.id));
            }
        }
    }
    if let Some(issue) = mismatch {
        return Err(issue);
    }
    for (i, t) in m.transitions.iter().enumerate() {
        let off = t.event == "ac.off";
        if off == t.reset.is_empty() {
            let code = if off {
                "MISSING_RESET"
            } else {
                "UNEXPECTED_RESET"
            };
            return Err(Issue::new(
                code,
                format!("/definition/transitions/{i}/reset"),
                &t.id,
            ));
        }
    }
    for (i, (event, ..)) in commands.iter().enumerate() {
        if !m.transitions.iter().any(|t| t.event == *event) {
            return Err(Issue::new(
                "COMMAND_WITHOUT_TRANSITION",
                format!("/definition/bindings/{}/id", i + 2),
                event,
            ));
        }
    }
    m.validate_structure(&PolicyProfile {
        model: m.reference.clone(),
        ..policy()
    })
    .map_err(|_| fail("INVALID_MODEL", "/definition"))
}

mod fixture;
pub use fixture::{Fixture, inspect_fixture};

mod timed;
pub(crate) use fixture::decode_history;
pub use timed::{Diagnostic, TimedDecision, TimedHome, TimedInput};
