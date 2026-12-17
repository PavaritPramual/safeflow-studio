mod common;
use automata_core::{
    Decision, Guard, Outcome,
    ReasonCode::{self, *},
    Reference, decide, decide_with, home,
};
use common::{request, state};

fn invalid(d: Decision, code: ReasonCode) {
    assert_eq!(d.outcome(), Outcome::Invalid);
    assert_eq!(d.reason_code, code);
    assert!(!d.reason.is_empty());
    assert!(d.next_state.is_none() && d.reset.is_empty());
}

#[test]
fn required_rule_cannot_disappear_from_request_or_model() {
    let mut req = request("110", "fan.on", 50);
    req.rules.clear();
    invalid(decide(req.clone()), RequiredRuleMissing);
    let mut model = home::model();
    model.rules.clear();
    invalid(
        decide_with(&model, &home::policy(), &req),
        RequiredRuleMissing,
    );
}

#[test]
fn model_then_rule_version_then_snapshot_are_checked_first() {
    let mut req = request("000", "nonsense", 1);
    req.model.version = 2;
    req.rules[0].version = 3;
    req.state.remove("windowOpen");
    invalid(decide(req.clone()), ModelNotFound);
    req.model.version = 1;
    invalid(decide(req.clone()), RuleNotFound);
    req.rules[0].version = 1;
    invalid(decide(req), InvalidState);
}

#[test]
fn unknown_data_is_not_a_command_denial() {
    let mut req = request("000", "fan.on", 1);
    req.state.insert("ghost".into(), false);
    invalid(decide(req), InvalidState);
    let mut req = request("000", "fan.on", 1);
    req.clocks.insert("ghost".into(), 0);
    invalid(decide(req), InvalidClock);
    invalid(decide(request("010", "window.open", 1)), UnknownCommand);
    invalid(decide(request("010", "fan.off", 1)), UnknownCommand);
}

#[test]
fn overlapping_edges_are_ambiguous_even_with_distinct_ids() {
    let mut model = home::model();
    let mut edge = model.transitions[1].clone();
    edge.id = "also-fan-on".into();
    edge.guard.push(Guard::Equals {
        field: "acOn".into(),
        value: false,
    });
    model.transitions.push(edge);
    invalid(
        decide_with(&model, &home::policy(), &request("000", "fan.on", 0)),
        AmbiguousTransition,
    );
}

#[test]
fn same_endpoints_with_disjoint_guards_are_valid() {
    let mut model = home::model();
    let mut other = model.transitions[1].clone();
    other.id = "fan-with-ac".into();
    other.guard.push(Guard::Equals {
        field: "acOn".into(),
        value: true,
    });
    model.transitions[1].guard.push(Guard::Equals {
        field: "acOn".into(),
        value: false,
    });
    model.transitions.push(other);
    for (bits, id) in [("010", "fan-with-ac"), ("000", "switch-fan-on")] {
        let d = decide_with(&model, &home::policy(), &request(bits, "fan.on", 0));
        assert_eq!(d.outcome(), Outcome::Allow);
        assert_eq!(d.transition_id.as_deref(), Some(id));
    }
}

#[test]
fn reject_bad_location_references_and_unrelated_writes() {
    let req = request("110", "ac.off", 50);
    let mut model = home::model();
    model.transitions[0].source_id = "unknown".into();
    invalid(decide_with(&model, &home::policy(), &req), InvalidState);
    let mut model = home::model();
    model.transitions[0].update = state("101");
    invalid(decide_with(&model, &home::policy(), &req), InvalidState);
    let mut model = home::model();
    model.transitions[0].target_id = "fan-on".into();
    invalid(decide_with(&model, &home::policy(), &req), InvalidState);
    let mut model = home::model();
    model.locations[0].value = true;
    invalid(decide_with(&model, &home::policy(), &req), InvalidState);
}

#[test]
fn clocks_and_rule_predicates_must_be_declared() {
    let req = request("110", "ac.off", 50);
    let mut model = home::model();
    model.transitions[0].reset.push("unknown".into());
    invalid(decide_with(&model, &home::policy(), &req), InvalidClock);
    let mut model = home::model();
    model.rules[0].forbidden.insert("ghost".into(), true);
    invalid(decide_with(&model, &home::policy(), &req), InvalidState);
}

#[test]
fn active_locations_come_from_external_snapshot() {
    let model = home::model();
    assert_eq!(model.initial_state, state("010"));
    let snapshot = state("110");
    let active: Vec<_> = model
        .locations
        .iter()
        .filter(|l| l.is_active(&snapshot))
        .map(|l| l.id.as_str())
        .collect();
    assert_eq!(active, ["window-open", "ac-on", "fan-off"]);
}

#[test]
fn a_new_forbidden_state_has_no_prior_violations() {
    let mut model = home::model();
    model.rules[0].forbidden = std::collections::BTreeMap::from([("fanOn".into(), true)]);
    let d = decide_with(&model, &home::policy(), &request("000", "fan.on", 1));
    assert_eq!(d.reason_code, PostStateViolation);
    assert_eq!(d.rule_id.as_deref(), Some("window-ac"));
    assert!(d.violated_rule_ids.is_empty());
    assert!(d.next_state.is_none());
}

#[test]
fn policy_requirements_are_not_hard_coded_in_the_evaluator() {
    let mut model = home::model();
    let mut req = request("000", "fan.on", 1);
    let mut policy = home::policy();
    policy.model = Reference::new("test-profile", 1);
    model.reference = policy.model.clone();
    req.model = policy.model.clone();
    policy.required_rules.clear();
    req.rules.clear();
    model.rules.clear();
    assert_eq!(
        decide_with(&model, &policy, &req).next_state,
        Some(state("001"))
    );
}

#[test]
fn reason_codes_have_stable_wire_names_and_outcomes() {
    use Outcome::*;
    for (code, outcome, wire) in [
        (TransitionAllowed, Allow, "TRANSITION_ALLOWED"),
        (RecoveryAllowed, Allow, "RECOVERY_ALLOWED"),
        (NoEnabledTransition, Deny, "NO_ENABLED_TRANSITION"),
        (GuardNotSatisfied, Deny, "GUARD_NOT_SATISFIED"),
        (PostStateViolation, Deny, "POST_STATE_VIOLATION"),
        (ModelNotFound, Invalid, "MODEL_NOT_FOUND"),
        (RuleNotFound, Invalid, "RULE_NOT_FOUND"),
        (RequiredRuleMissing, Invalid, "REQUIRED_RULE_MISSING"),
        (InvalidState, Invalid, "INVALID_STATE"),
        (InvalidClock, Invalid, "INVALID_CLOCK"),
        (UnknownCommand, Invalid, "UNKNOWN_COMMAND"),
        (AmbiguousTransition, Invalid, "AMBIGUOUS_TRANSITION"),
    ] {
        assert_eq!(code.outcome(), outcome);
        assert_eq!(code.as_str(), wire);
    }
}
