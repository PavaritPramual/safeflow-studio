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
fn direct_request_must_match_the_approved_rule_set_in_either_order() {
    let mut model = home::model();
    let mut policy = home::policy();
    let mut req = request("000", "fan.on", 50);
    let mut extra = model.rules[0].clone();
    extra.reference = Reference::new("fan-block", 1);
    extra.forbidden = [("fanOn".into(), true)].into();
    model.rules.push(extra.clone());

    let allowed = decide_with(&model, &policy, &req);
    assert_eq!(allowed.outcome(), Outcome::Allow);
    assert_eq!(allowed.next_state, Some(state("001")));
    assert!(allowed.reset.is_empty());

    req.rules.push(extra.reference.clone());
    let rejected = decide_with(&model, &policy, &req);
    req.rules.reverse();
    assert_eq!(rejected, decide_with(&model, &policy, &req));
    assert_eq!(rejected.rule_id.as_deref(), Some("fan-block"));
    assert_eq!(rejected.transition_id, None);
    invalid(rejected, RuleNotFound);

    // Only the policy can authorize the second rule.
    policy.required_rules.push(extra.reference);
    let denied = decide_with(&model, &policy, &req);
    assert_eq!(denied.reason_code, PostStateViolation);
    req.rules.reverse();
    assert_eq!(denied, decide_with(&model, &policy, &req));
    req.rules[1].version = 2;
    invalid(decide_with(&model, &policy, &req), RuleNotFound);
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

#[test]
fn home_registration_is_stricter_than_structural_validation() {
    let mut candidate = home::model();
    home::validate_candidate(&candidate, false).unwrap();
    candidate.initial_state = state("000");
    let issue = home::validate_candidate(&candidate, false).unwrap_err();
    assert_eq!(issue.path, "/definition/initial/acOn");
    assert_eq!(issue.element_id, "ac");
    assert_eq!(issue.code, "INITIAL_MISMATCH");

    let mut candidate = home::model();
    candidate.transitions[0].event = "fan.on".into();
    candidate.transitions[1].event = "ac.off".into();
    let issue = home::validate_candidate(&candidate, false).unwrap_err();
    assert_eq!(issue.code, "BINDING_MISMATCH"); // CE26
    assert_eq!(issue.path, "/definition/transitions/0/event");
    assert_eq!(issue.element_id, "switch-ac-off");

    let mut candidate = home::model();
    candidate.rules[0].forbidden.insert("acOn".into(), false);
    let issue = home::validate_candidate(&candidate, false).unwrap_err();
    assert_eq!(issue.code, "RULE_CONTENT_MISMATCH"); // CE27
    assert_eq!(issue.path, "/definition/rules/0/forbidden/acOn");
    assert_eq!(issue.element_id, "window-ac");
}

#[test]
fn home_requires_each_command_and_only_the_shutdown_reset() {
    for (index, code) in [
        (0, "MISSING_RESET"),
        (1, "UNEXPECTED_RESET"),
        (2, "DUPLICATE_RESET"),
        (3, "COMMAND_WITHOUT_TRANSITION"),
        (4, "INVALID_CLOCK"),
    ] {
        let mut m = home::model();
        match index {
            0 => m.transitions[0].reset.clear(),
            1 => m.transitions[1].reset.push("acRestMs".into()),
            2 => m.transitions[0].reset.push("acRestMs".into()),
            3 => {
                m.transitions.pop();
            }
            _ => m.clocks.clear(),
        }
        assert_eq!(home::validate_candidate(&m, false).unwrap_err().code, code);
    }
}

#[test]
fn rejects_repeated_request_rules_and_unsafe_millisecond_values() {
    let mut req = request("010", "ac.off", 0);
    req.rules.push(req.rules[0].clone());
    invalid(decide(req), RuleNotFound);
    let max = 9_007_199_254_740_991;
    assert_eq!(
        decide(request("010", "ac.off", max)).outcome(),
        Outcome::Allow
    );
    invalid(decide(request("010", "ac.off", max + 1)), InvalidClock);
    let mut m = home::model();
    m.transitions[0].guard.push(Guard::ClockAtLeast {
        clock: "acRestMs".into(),
        min_ms: max + 1,
    });
    assert_eq!(m.validate(&home::policy()).unwrap_err().0, InvalidClock);
}

// Optional until the joint examples land on dev. Run explicitly with the
// directory of the T1 checkout, without copying its files onto this branch.
#[test]
#[ignore = "requires the separate T1 fixture tree (T1_DIR)"]
fn t1_manifest_matches_raw_bytes_and_diagnostics() {
    use std::{fs, path::PathBuf};
    let dir = PathBuf::from(std::env::var_os("T1_DIR").expect("set T1_DIR"));
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(dir.join("cases.json")).unwrap()).unwrap();
    let mut counts = (0, 0);
    let mut ids = std::collections::BTreeSet::new();
    for row in manifest["cases"].as_array().unwrap() {
        let id = row["caseId"].as_str().unwrap();
        assert!(ids.insert(id));
        let raw = fs::read(dir.join(row["input"].as_str().unwrap())).unwrap();
        let want = &row["expected"];
        match home::inspect_fixture(&raw) {
            Ok(fixture) => {
                assert_eq!(want["validation"], "pass", "{id}");
                assert_eq!(want["semanticHash"], fixture.semantic_hash, "{id}");
                assert_eq!(
                    fs::read(dir.join(row["canonical"].as_str().unwrap())).unwrap(),
                    fixture.canonical,
                    "{id}"
                );
                counts.0 += 1;
            }
            Err(e) => {
                assert_eq!(want["validation"], "reject", "{id} {e:?}");
                let issue = &want["issues"][0];
                assert_eq!(issue["code"], e.code, "{id} {e:?}");
                assert_eq!(issue["path"], e.path, "{id}");
                assert_eq!(issue["elementId"], e.element_id, "{id}");
                assert_eq!(
                    issue["relatedPaths"],
                    serde_json::json!(e.related_paths),
                    "{id}"
                );
                counts.1 += 1;
            }
        }
    }
    assert_eq!(counts, (7, 14));
}

#[test]
#[ignore = "requires the separate T1 fixture tree (T1_DIR)"]
fn t1_decisions_match_the_existing_core_fields() {
    use std::{fs, path::PathBuf};
    let dir = PathBuf::from(std::env::var_os("T1_DIR").expect("set T1_DIR"));
    let mut ids = std::collections::BTreeSet::new();
    for entry in fs::read_dir(dir.join("decisions")).unwrap() {
        let file = entry.unwrap().path();
        if file.extension().is_none_or(|x| x != "json") {
            continue;
        }
        let row: serde_json::Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        let id = row["caseId"].as_str().unwrap();
        assert!(ids.insert(id.to_string()));
        let name = row["definitionCaseId"].as_str().unwrap();
        let candidate =
            home::inspect_fixture(&fs::read(dir.join(format!("models/{name}.json"))).unwrap());
        let want = &row["expectedCore"];
        if id == "CE15" {
            assert_eq!(candidate.unwrap_err().code, want["reasonCode"]);
            // Direct input of overlapping edges is exercised in diagnostics.rs.
            continue;
        }
        let fixture = candidate.unwrap();
        assert_eq!(fixture.semantic_hash, row["semanticHash"]);
        let input = &row["input"];
        let mut req = request(
            "010",
            input["command"].as_str().unwrap(),
            input["nowMs"].as_u64().unwrap(),
        );
        req.state = serde_json::from_value(input["state"].clone()).unwrap();
        req.clocks = serde_json::from_value(input["clocks"].clone()).unwrap();
        req.model = fixture.model.reference.clone();
        let mut policy = home::policy();
        policy.model = req.model.clone();
        assert_eq!(input["activeRuleIds"], serde_json::json!(["window-ac"]));
        let d = decide_with(&fixture.model, &policy, &req);
        assert_eq!(
            want["outcome"],
            format!("{:?}", d.outcome()).to_lowercase(),
            "{id}"
        );
        assert_eq!(want["reasonCode"], d.reason_code.as_str(), "{id}");
        assert_eq!(
            want["evaluatedTransitionId"],
            serde_json::json!(d.transition_id),
            "{id}"
        );
        assert_eq!(
            want["predictedState"],
            serde_json::json!(d.next_state),
            "{id}"
        );
        assert_eq!(want["proposedReset"], serde_json::json!(d.reset), "{id}");
    }
    assert_eq!(ids.len(), 12);
}

// Construct input from existing Rust types so CI exercises registration even
// before the independent T1 artifacts arrive on dev.
fn candidate_json() -> serde_json::Value {
    use serde_json::json;
    let m = home::model();
    let locations: Vec<_> = m
        .locations
        .iter()
        .map(|n| {
            json!({
                "id":n.id, "field":n.field, "value":n.value
            })
        })
        .collect();
    let transitions: Vec<_> = m
        .transitions
        .iter()
        .map(|t| {
            json!({
                "id":t.id, "event":t.event, "sourceId":t.source_id, "targetId":t.target_id,
                "update":t.update,"guard":[],"reset":t.reset
            })
        })
        .collect();
    json!({
        "layout":{},
        "definition":{
            "schemaVersion":"safeflow.model/0.3-draft.1","profile":"home-base",
            "model":{"id":"smart-home","revision":1},"timeUnit":"ms",
            "decisionOrder":["integrity","source","boolean","history","clock","postState"],
            "initial":m.initial_state,"locations":locations,"transitions":transitions,
            "clocks":[{"id":"acRestMs","initialHistory":false}],
            "bindings":[
                {"id":"window.open","kind":"external","field":"windowOpen","deviceId":"window","value":true},
                {"id":"window.close","kind":"external","field":"windowOpen","deviceId":"window","value":false},
                {"id":"ac.off","kind":"command","field":"acOn","deviceId":"ac","value":false},
                {"id":"fan.on","kind":"command","field":"fanOn","deviceId":"fan","value":true}
            ],
            "activeRuleIds":["window-ac"],
            "rules":[{"id":"window-ac","revision":1,"forbidden":m.rules[0].forbidden}]
        }
    })
}

#[test]
fn semantic_identity_excludes_layout_but_preserves_thresholds_and_decision_order() {
    use serde_json::json;
    let mut raw = candidate_json();
    let inspect = |v: &serde_json::Value| home::inspect_fixture(&serde_json::to_vec(v).unwrap());
    let base = inspect(&raw).unwrap();
    assert_eq!(
        base.semantic_hash,
        "e623087f6a8bacbd0f15bb96060b07dbeb70f44b7bfec7e14ab0d0864d4c133d"
    );
    raw["layout"] = json!({"fan-on":{"x":-15,"y":20}});
    for key in ["bindings", "locations", "transitions"] {
        raw["definition"][key].as_array_mut().unwrap().reverse();
    }
    assert_eq!(base.canonical, inspect(&raw).unwrap().canonical);
    let g = "/definition/transitions/0/guard";
    *raw.pointer_mut(g).unwrap() = json!([
        {"op":"equals","id":"a","field":"acOn","value":true},
        {"op":"clockAtLeast","id":"b","clockId":"acRestMs","minMs":180000}
    ]);
    let guarded = inspect(&raw).unwrap();
    raw.pointer_mut(g)
        .unwrap()
        .as_array_mut()
        .unwrap()
        .reverse();
    assert_eq!(guarded.canonical, inspect(&raw).unwrap().canonical);
    raw.pointer_mut(g).unwrap()[0]["minMs"] = json!(180001);
    assert_ne!(guarded.semantic_hash, inspect(&raw).unwrap().semantic_hash);
    raw["definition"]["decisionOrder"]
        .as_array_mut()
        .unwrap()
        .swap(1, 2);
    assert_eq!(inspect(&raw).unwrap_err().code, "INVALID_ORDER");
}

#[test]
fn admission_checks_the_entire_registry_and_rejects_unknown_fields() {
    use serde_json::json;
    for (ptr, bad, code) in [
        ("/bindings/2/deviceId", json!("fan"), "BINDING_MISMATCH"),
        ("/bindings/0/kind", json!("command"), "BINDING_MISMATCH"),
        (
            "/activeRuleIds",
            json!(["window-ac", "window-ac"]),
            "RULE_SET_MISMATCH",
        ),
        ("/activeRuleIds", json!([]), "RULE_SET_MISMATCH"),
        ("/rules/0/revision", json!(2), "RULE_VERSION_MISMATCH"),
        (
            "/model/revision",
            json!(4294967296_u64),
            "NUMBER_OUT_OF_RANGE",
        ),
        ("/transitions/1/id", json!("bad ID"), "INVALID_ID"),
        ("/clocks/0/initialHistory", json!(true), "INITIAL_HISTORY"),
    ] {
        let mut raw = candidate_json();
        *raw["definition"].pointer_mut(ptr).unwrap() = bad;
        let err = home::inspect_fixture(&serde_json::to_vec(&raw).unwrap()).unwrap_err();
        assert_eq!(err.code, code, "{ptr}");
    }
    let mut raw = candidate_json();
    raw["definition"]["locations"][0] = json!(["window-closed", "windowOpen", false]);
    let err = home::inspect_fixture(&serde_json::to_vec(&raw).unwrap()).unwrap_err();
    assert_eq!(err.code, "INVALID_SHAPE");
    assert_eq!(err.path, "/definition/locations/0");
    let mut raw = candidate_json();
    raw["definition"]["extra"] = json!(1);
    let err = home::inspect_fixture(&serde_json::to_vec(&raw).unwrap()).unwrap_err();
    assert_eq!(err.code, "UNKNOWN_FIELD");
    assert_eq!(err.path, "/definition/extra");
}
