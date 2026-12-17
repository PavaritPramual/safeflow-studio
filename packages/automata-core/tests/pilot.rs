//! Direct Core tests, independent of simulator execution and HTTP.
mod common;
use automata_core::{Decision, DecisionRequest, Outcome, ReasonCode::*, State, decide};
use common::{request, state};

fn evaluate(id: &str, req: DecisionRequest) -> Decision {
    let d = decide(req);
    println!("{id} {:?} {d:?}", d.outcome());
    assert!(!d.reason.trim().is_empty());
    d
}

fn recovery(d: Decision, expected: State) {
    assert_eq!(d.outcome(), Outcome::Allow);
    assert_eq!(d.reason_code, RecoveryAllowed);
    assert_eq!(d.rule_id.as_deref(), Some("window-ac"));
    assert_eq!(d.transition_id.as_deref(), Some("switch-ac-off"));
    assert_eq!(d.violated_rule_ids, ["window-ac"]);
    assert_eq!(d.next_state, Some(expected));
    assert_eq!(d.reset, ["acRestMs"]);
}

fn blocked_fan(d: &Decision) {
    assert_eq!(d.outcome(), Outcome::Deny);
    assert_eq!(d.reason_code, PostStateViolation);
    assert_eq!(d.transition_id.as_deref(), Some("switch-fan-on"));
    assert_eq!(d.rule_id.as_deref(), Some("window-ac"));
    assert_eq!(d.violated_rule_ids, ["window-ac"]);
    assert!(d.next_state.is_none() && d.reset.is_empty());
}

#[test]
fn h1_ac_off_repairs_violation() {
    recovery(evaluate("H1", request("110", "ac.off", 50)), state("100"));
}

#[test]
fn h2_fan_does_not_repair_violation() {
    blocked_fan(&evaluate("H2", request("110", "fan.on", 50)));
}

#[test]
fn h3_fan_allowed_after_repair() {
    let d = evaluate("H3", request("100", "fan.on", 75));
    assert_eq!(d.outcome(), Outcome::Allow);
    assert_eq!(d.reason_code, TransitionAllowed);
    assert_eq!(d.transition_id.as_deref(), Some("switch-fan-on"));
    assert!(d.violated_rule_ids.is_empty());
    assert_eq!(d.next_state, Some(state("101")));
    assert!(d.reset.is_empty());
}

#[test]
fn h4_two_distinct_requests_keep_the_same_snapshot() {
    let mut req = request("110", "fan.on", 50);
    for (id, time) in [("H4.1", 50), ("H4.2", 75)] {
        req.time_ms = time;
        let d = evaluate(id, req.clone());
        blocked_fan(&d);
        if let Some(next) = d.next_state {
            req.state = next;
        }
        assert_eq!(req.state, state("110"));
    }
}

#[test]
fn new_01_fan_already_running() {
    let d = evaluate("NEW-01", request("001", "fan.on", 91));
    assert_eq!(d.outcome(), Outcome::Deny);
    assert_eq!(d.reason_code, NoEnabledTransition);
    assert_eq!(d.transition_id, None);
    assert_eq!(d.rule_id, None);
    assert!(d.violated_rule_ids.is_empty());
    assert!(d.next_state.is_none() && d.reset.is_empty());
}

#[test]
fn new_02_ac_off_preserves_running_fan() {
    recovery(
        evaluate("NEW-02", request("111", "ac.off", 117)),
        state("101"),
    );
}

#[test]
fn already_on_precedes_post_state_check_even_in_violation() {
    let d = decide(request("111", "fan.on", 50));
    assert_eq!(d.reason_code, NoEnabledTransition);
    assert_eq!(d.violated_rule_ids, ["window-ac"]);
    assert_eq!(d.transition_id, None);
    assert_eq!(d.next_state, None);
}
