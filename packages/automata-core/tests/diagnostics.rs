mod common;

use automata_core::{
    Decision, DecisionRequest, Guard, Model, Outcome, ReasonCode::*, decide_with, home,
};
use common::{request, state};

fn assert_invalid_reasons(model: Model) {
    let policy = home::policy();
    let validation = model.validate(&policy);
    let decisions =
        ["fan.on", "ac.off"].map(|cmd| decide_with(&model, &policy, &request("110", cmd, 50)));
    let Err((code, reason)) = validation else {
        panic!("model accepted: {decisions:?}");
    };
    assert_eq!(code, InvalidState);
    assert!(!reason.trim().is_empty());
    for d in decisions {
        assert_eq!(d.outcome(), Outcome::Invalid);
        assert_eq!(d.reason_code, code);
        assert_eq!(d.reason, reason);
        assert!(d.next_state.is_none() && d.reset.is_empty());
    }
}

#[test]
fn empty_rule_reason() {
    let mut model = home::model();
    model.rules[0].reason.clear();
    assert_invalid_reasons(model);
}

#[test]
fn whitespace_only_rule_reason() {
    let mut model = home::model();
    model.rules[0].reason = " \t\n\u{2003}".into();
    assert_invalid_reasons(model);
}

#[test]
fn empty_recovery_reason() {
    let mut model = home::model();
    model.rules[0].recovery_reason.clear();
    assert_invalid_reasons(model);
}

#[test]
fn whitespace_only_recovery_reason() {
    let mut model = home::model();
    model.rules[0].recovery_reason = "\r\n \u{a0}".into();
    assert_invalid_reasons(model);
}

#[test]
fn both_reasons_empty_block_denial_and_recovery() {
    let mut model = home::model();
    model.rules[0].reason.clear();
    model.rules[0].recovery_reason.clear();
    assert_invalid_reasons(model);
}

#[test]
fn valid_reasons_preserve_existing_decisions() {
    let mut model = home::model();
    model.rules[0].reason = "  ปิดหน้าต่างก่อน  ".into();
    model.rules[0].recovery_reason = "ปิดแอร์แล้วบ้านกลับมาตรงกฎ".into();
    let policy = home::policy();
    model.validate(&policy).unwrap();
    let denied = decide_with(&model, &policy, &request("110", "fan.on", 50));
    assert_eq!(denied.reason_code, PostStateViolation);
    assert_eq!(denied.reason, model.rules[0].reason);
    assert_eq!(denied.next_state, None);
    let allowed = decide_with(&model, &policy, &request("110", "ac.off", 50));
    assert_eq!(allowed.reason_code, RecoveryAllowed);
    assert_eq!(allowed.reason, model.rules[0].recovery_reason);
    assert_eq!(allowed.next_state, Some(state("100")));
}

fn equals(field: &str, value: bool) -> Guard {
    Guard::Equals {
        field: field.into(),
        value,
    }
}

fn guarded_fan() -> Model {
    let mut model = home::model();
    let mut other = model.transitions[1].clone();
    model.transitions[1].guard = vec![equals("windowOpen", true)];
    other.id = "fan-with-ac".into();
    other.guard = vec![equals("windowOpen", false), equals("acOn", true)];
    model.transitions.push(other);
    model
}

fn in_both_orders(mut model: Model, req: &DecisionRequest) -> Decision {
    let policy = home::policy();
    let first = decide_with(&model, &policy, req);
    model.transitions.reverse();
    assert_eq!(first, decide_with(&model, &policy, req));
    assert!(!first.reason.trim().is_empty());
    first
}

#[test]
fn guard_failure_is_independent_of_transition_order() {
    let d = in_both_orders(guarded_fan(), &request("000", "fan.on", 50));
    assert_eq!(d.outcome(), Outcome::Deny);
    assert_eq!(d.reason_code, GuardNotSatisfied);
    assert_eq!(d.transition_id, None);
}

#[test]
fn multiple_failed_guards_have_stable_diagnostics() {
    let mut model = guarded_fan();
    model.transitions[1].guard.push(equals("acOn", true));
    let mut third = model.transitions[1].clone();
    third.id = "fan-open-without-ac".into();
    third.guard = vec![equals("windowOpen", true), equals("acOn", false)];
    model.transitions.push(third);
    let req = request("000", "fan.on", 50);
    let expected = decide_with(&model, &home::policy(), &req);
    assert_eq!(expected.reason_code, GuardNotSatisfied);
    assert_eq!(expected.transition_id, None);
    for _ in 0..3 {
        model.transitions[1..].rotate_left(1);
        assert_eq!(in_both_orders(model.clone(), &req), expected);
    }
}

#[test]
fn single_failed_guard_preserves_transition_id() {
    let mut model = home::model();
    model.transitions[1].guard.push(equals("windowOpen", true));
    let d = in_both_orders(model, &request("000", "fan.on", 50));
    assert_eq!(d.reason_code, GuardNotSatisfied);
    assert_eq!(d.transition_id.as_deref(), Some("switch-fan-on"));
    assert_eq!(d.reason, "Device guard not satisfied.");
}

#[test]
fn enabled_transition_wins_over_failed_guards() {
    let d = in_both_orders(guarded_fan(), &request("010", "fan.on", 50));
    assert_eq!(d.reason_code, TransitionAllowed);
    assert_eq!(d.transition_id.as_deref(), Some("fan-with-ac"));
    assert_eq!(d.next_state, Some(state("011")));
}

#[test]
fn ambiguous_transition_remains_invalid() {
    let mut model = guarded_fan();
    model.transitions[2].guard = vec![equals("acOn", true)];
    let d = in_both_orders(model, &request("110", "fan.on", 50));
    assert_eq!(d.outcome(), Outcome::Invalid);
    assert_eq!(d.reason_code, AmbiguousTransition);
    assert_eq!(d.transition_id, None);
}

#[test]
fn clock_guard_diagnostics_are_order_independent() {
    let mut model = guarded_fan();
    model.transitions[2].guard.push(Guard::ClockAtLeast {
        clock: "acRestMs".into(),
        min_ms: 50,
    });
    let mut req = request("010", "fan.on", 50);
    let missing = in_both_orders(model.clone(), &req);
    assert_eq!(missing.reason_code, InvalidClock);
    assert_eq!(missing.transition_id.as_deref(), Some("fan-with-ac"));

    req.clocks.insert("acRestMs".into(), 49);
    let mixed = in_both_orders(model.clone(), &req);
    assert_eq!(mixed.reason_code, GuardNotSatisfied);
    assert_eq!(mixed.transition_id, None);
    model.transitions.remove(1);
    let single = in_both_orders(model, &req);
    assert_eq!(single.reason_code, GuardNotSatisfied);
    assert_eq!(single.transition_id.as_deref(), Some("fan-with-ac"));
    assert_eq!(single.reason, "Required rest time has not elapsed.");
}

#[test]
fn inactive_sources_do_not_blame_the_last_target() {
    let mut model = home::model();
    model.transitions[0].event = "fan.on".into();
    model.transitions[0].guard.push(equals("windowOpen", false));
    model.transitions[1].guard.push(equals("windowOpen", true));
    let d = in_both_orders(model, &request("001", "fan.on", 50));
    assert_eq!(d.reason_code, NoEnabledTransition);
    assert_eq!(d.transition_id, None);
}
