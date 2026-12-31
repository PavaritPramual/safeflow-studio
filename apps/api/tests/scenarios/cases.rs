//! Frozen expected outcomes from the reviewed seven-row oracle, independent of Core.
use serde::Serialize;
use serde_json::{Value, json};

pub const ORACLE: &str = "ece7cb44147e2fabd3f880292bb4323139a4e6de";

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
    pub at_ms: u64,
    pub action: &'static str,
    pub before: &'static str,
    pub after: &'static str,
    pub outcome: &'static str,
    pub reason: &'static str,
    pub measured: bool,
}

const fn step(
    at_ms: u64,
    before: &'static str,
    action: &'static str,
    outcome: &'static str,
    after: &'static str,
    reason: &'static str,
) -> Step {
    Step {
        at_ms,
        action,
        before,
        outcome,
        after,
        reason,
        measured: true,
    }
}

const fn setup(step: Step) -> Step {
    Step {
        measured: false,
        ..step
    }
}

const OPEN: Step = setup(step(
    25,
    "010",
    "window.open",
    "event",
    "110",
    "external event",
));
const OFF: Step = step(
    50,
    "110",
    "ac.off",
    "allow",
    "100",
    "recover by stopping AC",
);
const DENY: Step = step(
    50,
    "110",
    "fan.on",
    "deny",
    "110",
    "window-ac remains violated",
);
const FAN: Step = setup(step(25, "010", "fan.on", "allow", "011", "window closed"));

// Bit order is window / AC / fan. Each slice starts with a separate reset.
pub const CASES: &[(&str, &[Step])] = &[
    ("H1", &[OPEN, OFF]),
    ("H2", &[OPEN, DENY]),
    (
        "H3",
        &[
            OPEN,
            setup(OFF),
            step(75, "100", "fan.on", "allow", "101", "AC off"),
        ],
    ),
    ("H4", &[OPEN, DENY, Step { at_ms: 75, ..DENY }]),
    (
        "NEW-01",
        &[
            FAN,
            setup(step(50, "011", "ac.off", "allow", "001", "stop AC only")),
            step(91, "001", "fan.on", "deny", "001", "fan already on"),
        ],
    ),
    (
        "NEW-02",
        &[
            FAN,
            setup(step(
                50,
                "011",
                "window.open",
                "event",
                "111",
                "external event",
            )),
            step(
                117,
                "111",
                "ac.off",
                "allow",
                "101",
                "recover without changing fan",
            ),
        ],
    ),
];

pub fn devices(bits: &str) -> Value {
    let b = bits.as_bytes();
    json!({"windowOpen": b[0] == b'1', "acOn": b[1] == b'1', "fanOn": b[2] == b'1'})
}

pub fn snapshot(bits: &str, time: u64) -> Value {
    let mut state = devices(bits);
    state["timeMs"] = json!(time);
    state
}
