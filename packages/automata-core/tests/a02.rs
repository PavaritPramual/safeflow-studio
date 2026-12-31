mod common;
use automata_core::{
    decide, decide_with,
    evidence::{Action, TRACE_SCHEMA, TraceStep, pilot_semantic_hash, pilot_trace_digest},
    home::{inspect_fixture, policy},
};
use serde_json::{Value, json};

const BASE: &[u8] = include_bytes!("../../../docs/experiments/0.3.0/core/models/BASE.json");
const TIME: &[u8] = include_bytes!("../../../docs/experiments/0.3.0/core/models/TIME.json");
const STEPS: &[u8] = include_bytes!("../docs/evidence/a02/steps.json");
const RESULT: &[u8] = include_bytes!("../docs/evidence/a02/result.json");

#[test]
fn pilot_matches_base_identity_and_every_decision() {
    let base = inspect_fixture(BASE).unwrap();
    let hash = pilot_semantic_hash().unwrap();
    assert_eq!(hash, base.semantic_hash);
    assert_ne!(hash, inspect_fixture(TIME).unwrap().semantic_hash);
    let report: Value = serde_json::from_slice(RESULT).unwrap();
    assert_eq!(report["semanticHash"], hash);
    assert_eq!(report["baseSemanticHash"], hash);
    for n in 0..8 {
        for cmd in ["ac.off", "fan.on"] {
            let req = common::request(&format!("{n:03b}"), cmd, 50);
            let expected = decide_with(&base.model, &policy(), &req);
            assert_eq!(decide(req), expected, "{n:03b}/{cmd}");
        }
    }
}

#[test]
fn object_keys_sets_and_coordinates_preserve_semantics_and_diagnostics() {
    let time = inspect_fixture(TIME).unwrap();
    let mut raw: Value = serde_json::from_slice(TIME).unwrap();
    raw.sort_all_objects();
    let sorted = serde_json::to_vec_pretty(&raw).unwrap();
    assert_ne!(sorted, TIME);
    assert_eq!(time.canonical, inspect_fixture(&sorted).unwrap().canonical);
    raw["layout"]["ac-on"]["x"] = json!(-31);
    for path in [
        "/locations",
        "/bindings",
        "/transitions/2/guard",
        "/transitions",
    ] {
        raw["definition"]
            .pointer_mut(path)
            .unwrap()
            .as_array_mut()
            .unwrap()
            .reverse();
    }
    let other = inspect_fixture(&serde_json::to_vec(&raw).unwrap()).unwrap();
    assert_eq!(time.canonical, other.canonical);
    assert_eq!(time.semantic_hash, other.semantic_hash);
    let mut profile = policy();
    profile.model = time.model.reference.clone();
    for (bits, elapsed) in [
        ("100", None),
        ("000", None),
        ("000", Some(179999)),
        ("000", Some(180000)),
    ] {
        let mut req = common::request(bits, "ac.on", 180000);
        req.model = profile.model.clone();
        if let Some(ms) = elapsed {
            req.clocks.insert("acRestMs".into(), ms);
        }
        assert_eq!(
            decide_with(&time.model, &profile, &req),
            decide_with(&other.model, &profile, &req)
        );
    }
}

#[test]
fn one_change_alters_identity_or_returns_a_located_error() {
    let time = inspect_fixture(TIME).unwrap();
    let original: Value = serde_json::from_slice(TIME).unwrap();
    for (path, change) in [
        ("/definition/transitions/2/guard/1/minMs", json!(180001)),
        ("/definition/transitions/2/guard/0/id", json!("another-id")),
    ] {
        let mut raw = original.clone();
        *raw.pointer_mut(path).unwrap() = change;
        let changed = inspect_fixture(&serde_json::to_vec(&raw).unwrap()).unwrap();
        assert_eq!(time.model.reference, changed.model.reference);
        assert_ne!(time.semantic_hash, changed.semantic_hash, "{path}");
    }
    for (path, change, code, location) in [
        (
            "/definition/transitions/0/reset",
            json!([]),
            "MISSING_RESET",
            "/definition/transitions/0/reset",
        ),
        (
            "/definition/initial/acOn",
            json!(false),
            "INITIAL_MISMATCH",
            "/definition/initial/acOn",
        ),
        (
            "/definition/bindings/2/deviceId",
            json!("fan"),
            "BINDING_MISMATCH",
            "/definition/bindings/2",
        ),
        (
            "/definition/rules/0/forbidden/windowOpen",
            json!(false),
            "RULE_CONTENT_MISMATCH",
            "/definition/rules/0/forbidden/windowOpen",
        ),
        (
            "/definition/activeRuleIds",
            json!([]),
            "RULE_SET_MISMATCH",
            "/definition/activeRuleIds",
        ),
        (
            "/definition/transitions/1/id",
            json!("switch-ac-off"),
            "DUPLICATE_ID",
            "/definition/transitions/1/id",
        ),
        (
            "/definition/transitions/2/guard/1/minMs",
            json!(9007199254740992u64),
            "NUMBER_OUT_OF_RANGE",
            "/definition/transitions/2/guard/1/minMs",
        ),
    ] {
        let mut raw = original.clone();
        *raw.pointer_mut(path).unwrap() = change;
        let error = inspect_fixture(&serde_json::to_vec(&raw).unwrap()).unwrap_err();
        assert_eq!(
            (error.code, error.path.as_str()),
            (code, location),
            "{path}"
        );
    }
    for (parent, field) in [("/layout/ac-on", "color"), ("/definition", "extra")] {
        let mut raw = original.clone();
        raw.pointer_mut(parent).unwrap()[field] = json!("red");
        let error = inspect_fixture(&serde_json::to_vec(&raw).unwrap()).unwrap_err();
        assert_eq!(error.code, "UNKNOWN_FIELD");
        assert_eq!(error.path, format!("{parent}/{field}"));
    }
    let dup = include_bytes!("../../../docs/experiments/0.3.0/core/models/KEY.json");
    let error = inspect_fixture(dup).unwrap_err();
    assert_eq!(
        (error.code, error.path.as_str()),
        ("DUPLICATE_KEY", "/definition/initial/acOn")
    );
}

#[test]
fn digest_is_repeatable_key_independent_and_order_sensitive() {
    let report: Value = serde_json::from_slice(RESULT).unwrap();
    let mut steps: Vec<TraceStep> = serde_json::from_slice(STEPS).unwrap();
    let ab = pilot_trace_digest(&steps).unwrap();
    assert_eq!(report["schema"], TRACE_SCHEMA);
    assert_eq!(report["traceDigestAB"], ab);
    assert_eq!(pilot_trace_digest(&steps).unwrap(), ab);
    let mut raw: Value = serde_json::from_slice(STEPS).unwrap();
    raw.sort_all_objects();
    let reordered = serde_json::to_vec(&raw).unwrap();
    assert!(
        String::from_utf8(reordered.clone())
            .unwrap()
            .starts_with(r#"[{"action":"#)
    );
    let sorted: Vec<TraceStep> = serde_json::from_slice(&reordered).unwrap();
    assert_eq!(pilot_trace_digest(&sorted).unwrap(), ab);
    steps.reverse();
    assert_eq!((steps[0].sequence, steps[1].sequence), (2, 1));
    let ba = pilot_trace_digest(&steps).unwrap();
    assert_ne!(ab, ba);
    assert_eq!(report["traceDigestBA"], ba);
    if let Action::Command {
        ref mut attempt_count,
        ..
    } = steps[0].action
    {
        *attempt_count = 2;
    }
    assert_ne!(pilot_trace_digest(&steps).unwrap(), ba);
}

#[test]
fn trace_projection_rejects_extra_fields_duplicates_and_unsafe_numbers() {
    let raw: Value = serde_json::from_slice(STEPS).unwrap();
    for (parent, field) in [
        ("/0", "resetToken"),
        ("/1/action", "authorization"),
        ("/0/stateBefore", "extra"),
    ] {
        let mut changed = raw.clone();
        changed.pointer_mut(parent).unwrap()[field] = json!("forbidden");
        assert!(serde_json::from_value::<Vec<TraceStep>>(changed).is_err());
    }
    let duplicate = std::str::from_utf8(STEPS).unwrap().replacen(
        r#""sequence": 1"#,
        r#""sequence":1,"sequence":1"#,
        1,
    );
    assert!(serde_json::from_str::<Vec<TraceStep>>(&duplicate).is_err());
    for path in ["/0/sequence", "/1/evaluatedAt", "/1/action/attemptCount"] {
        let mut changed = raw.clone();
        *changed.pointer_mut(path).unwrap() = json!(9007199254740992u64);
        let steps: Vec<TraceStep> = serde_json::from_value(changed).unwrap();
        let error = pilot_trace_digest(&steps).unwrap_err();
        assert_eq!(error.path, format!("/entries{path}"));
        assert_eq!(error.code, "NUMBER_OUT_OF_RANGE");
    }
}
