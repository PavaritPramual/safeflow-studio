//! Clock regressions for the pilot and the separate timed profile.
mod common;
use automata_core::{Guard, Model, ReasonCode::*, State, Transition, decide, decide_with, home};
use common::{request, state};

fn timed_model() -> Model {
    let mut model = home::model();
    model.transitions.push(Transition {
        id: "switch-ac-on".into(),
        event: "ac.on".into(),
        source_id: "ac-off".into(),
        target_id: "ac-on".into(),
        guard: vec![
            Guard::Equals {
                field: "windowOpen".into(),
                value: false,
            },
            Guard::ClockAtLeast {
                clock: "acRestMs".into(),
                min_ms: 180_000,
            },
        ],
        update: State::from([("acOn".into(), true)]),
        reset: vec![],
    });
    model
}

#[test]
fn equal_time_and_devices_different_histories() {
    let model = timed_model();
    for (off_time, expected) in [
        (20_001, GuardNotSatisfied),
        (20_000, TransitionAllowed),
        (19_999, TransitionAllowed),
    ] {
        let mut req = request("000", "ac.on", 200_000);
        req.clocks.insert("acRestMs".into(), req.time_ms - off_time);
        let d = decide_with(&model, &home::policy(), &req);
        assert_eq!(d.reason_code, expected);
        assert_eq!(
            d.next_state,
            (expected == TransitionAllowed).then(|| state("010"))
        );
        assert!(d.reset.is_empty());
    }
}

#[test]
fn missing_or_impossible_history_is_invalid() {
    let model = timed_model();
    for elapsed in [None, Some(200_001)] {
        let mut req = request("000", "ac.on", 200_000);
        if let Some(ms) = elapsed {
            req.clocks.insert("acRestMs".into(), ms);
        }
        let d = decide_with(&model, &home::policy(), &req);
        assert_eq!(d.reason_code, InvalidClock);
        assert!(d.next_state.is_none() && d.reset.is_empty());
    }
}

#[test]
fn repeated_off_and_external_snapshots_do_not_restart_the_clock() {
    let model = timed_model();
    let policy = home::policy();
    let first = decide_with(&model, &policy, &request("010", "ac.off", 20_000));
    assert_eq!(first.reset, ["acRestMs"]);
    // Test fixture supplies the observed shutdown instant and subsequent sensor readings.
    let observed_off = 20_000;
    for (time, bits, cmd, expected) in [
        (100_000, "000", "ac.off", NoEnabledTransition),
        (200_000, "100", "ac.on", GuardNotSatisfied),
        (200_001, "000", "ac.on", TransitionAllowed),
    ] {
        let mut req = request(bits, cmd, time);
        req.clocks.insert("acRestMs".into(), time - observed_off);
        let d = decide_with(&model, &policy, &req);
        assert_eq!(d.reason_code, expected);
        assert!(d.reset.is_empty());
    }
}

#[test]
fn clock_experiment_does_not_expand_pilot_command_set() {
    assert_eq!(
        decide(request("000", "ac.on", 200_000)).reason_code,
        UnknownCommand
    );
}

mod j1 {
    use super::*;
    use automata_core::{
        Outcome, Reference, Rule,
        home::{TimedHome, TimedInput},
    };
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};

    fn read(path: &str) -> Vec<u8> {
        std::fs::read(format!(
            "{}/../../docs/experiments/0.4.0/{path}",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap()
    }
    fn data(path: &str) -> Value {
        serde_json::from_slice(&read(path)).unwrap()
    }
    fn baseline() -> TimedHome {
        let expected = data("core/decisions/CE03.json");
        TimedHome::load(
            &read("core/model.json"),
            expected["semanticHash"].as_str().unwrap(),
        )
        .unwrap()
    }
    fn input(bits: &str, cmd: &str, elapsed: Option<u64>) -> TimedInput {
        TimedInput {
            state: state(bits),
            active_rule_ids: vec!["window-ac".into()],
            command: cmd.into(),
            now_ms: 180050,
            clocks: elapsed
                .into_iter()
                .map(|t| ("acRestMs".into(), t))
                .collect(),
        }
    }
    // Independent pin for intentionally altered candidates. Never change the J1 oracle.
    fn candidate(doc: &Value) -> TimedHome {
        let mut d = doc["definition"].clone();
        fn sort(v: &mut Value) {
            v.as_array_mut()
                .unwrap()
                .sort_by_key(|x| x["id"].to_string());
        }
        for key in ["bindings", "locations", "transitions", "clocks", "rules"] {
            sort(&mut d[key]);
        }
        for edge in d["transitions"].as_array_mut().unwrap() {
            sort(&mut edge["guard"]);
        }
        let hash = format!("{:x}", Sha256::digest(d.to_string().as_bytes()));
        TimedHome::load(doc.to_string().as_bytes(), &hash).unwrap()
    }
    #[test]
    fn t1_canonical_and_all_eleven_decisions_including_ce09_ce10() {
        let h = baseline();
        assert_eq!(h.canonical(), read("core/canonical.json"));
        let mut totals = [0; 3];
        for id in [
            "CE02",
            "CE03",
            "CE04",
            "CE09-W",
            "CE09-MISSING",
            "CE10",
            "CE12-A",
            "CE12-B",
            "CE12-C",
            "CE12-D",
            "RECOVER",
        ] {
            let case = data(&format!("core/decisions/{id}.json"));
            assert_eq!(case["semanticHash"], h.semantic_hash());
            let result = h.decide(serde_json::from_value(case["input"].clone()).unwrap());
            totals[match result.outcome {
                Outcome::Allow => 0,
                Outcome::Deny => 1,
                Outcome::Invalid => 2,
            }] += 1;
            let mut got = serde_json::to_value(result).unwrap();
            let mut expected = case["expectedCore"].clone();
            // The Thai explanation in T1 is illustrative. Compare all structured evidence.
            for v in [&mut got, &mut expected] {
                assert!(
                    !v.as_object_mut()
                        .unwrap()
                        .remove("reason")
                        .unwrap()
                        .as_str()
                        .unwrap()
                        .is_empty()
                );
            }
            assert_eq!(got, expected, "{id}");
        }
        assert_eq!(totals, [4, 5, 2]);
    }
    #[test]
    fn reordered_definition_retains_guard_identity_and_blocks_rebinding() {
        let h = baseline();
        let mut d = data("core/model.json");
        d["definition"]["transitions"][2]["guard"]
            .as_array_mut()
            .unwrap()
            .reverse();
        d["definition"]["transitions"]
            .as_array_mut()
            .unwrap()
            .reverse();
        d["layout"] = json!({});
        let reordered = TimedHome::load(d.to_string().as_bytes(), h.semantic_hash()).unwrap();
        assert_eq!(reordered.canonical(), h.canonical());
        assert_eq!(
            reordered.decide(input("000", "ac.on", Some(9))),
            h.decide(input("000", "ac.on", Some(9)))
        );
        d["definition"]["transitions"][0]["guard"][0]["id"] = json!("new-rest");
        assert_eq!(
            TimedHome::load(d.to_string().as_bytes(), h.semantic_hash())
                .unwrap_err()
                .code,
            "SEMANTIC_HASH_MISMATCH"
        );
        let new = candidate(&d);
        assert_eq!(
            new.decide(input("000", "ac.on", Some(9)))
                .failed_guard_ids
                .unwrap(),
            ["new-rest"]
        );
        let no_source = h.decide(input("010", "ac.on", None));
        assert_eq!(no_source.reason_code, "NO_ENABLED_TRANSITION");
        assert_eq!(no_source.failed_guard_ids, None);
        assert!(
            h.decide(input("000", "ac.off", Some(0)))
                .proposed_reset
                .is_empty()
        );
    }
    fn eq(id: &str, field: &str, value: bool) -> Value {
        json!({"id":id,"op":"equals","field":field,"value":value})
    }
    #[test]
    fn ce15_overlap_and_ce16_disjoint_false_denial() {
        let mut doc = data("core/model.json");
        let mut other = doc["definition"]["transitions"][1].clone();
        other["id"] = json!("fan-alt");
        other["guard"] = json!([eq("a0", "acOn", false)]);
        doc["definition"]["transitions"][1]["guard"] = json!([eq("w0", "windowOpen", false)]);
        doc["definition"]["transitions"]
            .as_array_mut()
            .unwrap()
            .push(other);
        let issue =
            TimedHome::load(doc.to_string().as_bytes(), baseline().semantic_hash()).unwrap_err();
        assert_eq!(issue.code, "AMBIGUOUS_TRANSITION");
        assert_eq!(issue.related_paths.len(), 1);
        doc["definition"]["transitions"][1]["guard"] = json!([eq("w1", "windowOpen", true)]);
        doc["definition"]["transitions"][3]["guard"] =
            json!([eq("w0", "windowOpen", false), eq("a1", "acOn", true)]);
        let normal = baseline().decide(input("000", "fan.on", None));
        assert_eq!(normal.predicted_state, Some(state("001")));
        for _ in 0..2 {
            let h = candidate(&doc);
            let result = h.decide(input("000", "fan.on", None));
            assert_eq!(result.reason_code, "GUARD_NOT_SATISFIED");
            assert_eq!(result.related_transition_ids, ["fan-alt", "switch-fan-on"]);
            assert_eq!(result.failed_guard_ids.unwrap(), ["a1", "w1"]);
            assert_eq!(result.evaluated_transition_id, None);
            let mut bad = h.model().clone();
            for t in &mut bad.transitions {
                t.guard.clear();
            }
            let mut req = request("000", "fan.on", 0);
            req.model = bad.reference.clone();
            assert_eq!(
                decide_with(
                    &bad,
                    &automata_core::PolicyProfile {
                        model: req.model.clone(),
                        ..home::policy()
                    },
                    &req
                )
                .reason_code,
                AmbiguousTransition
            );
            doc["definition"]["transitions"]
                .as_array_mut()
                .unwrap()
                .reverse();
        }
    }

    #[test]
    fn ce17_to_ce19_synthetic_only_multi_rule_recovery_and_unsafe_candidate() {
        for (id, fields, bits, cmd, expected) in [
            (
                "waf",
                vec!["windowOpen", "acOn", "fanOn"],
                "110",
                "fan.on",
                PostStateViolation,
            ),
            (
                "af",
                vec!["acOn", "fanOn"],
                "111",
                "ac.off",
                RecoveryAllowed,
            ),
            (
                "wf",
                vec!["windowOpen", "fanOn"],
                "111",
                "ac.off",
                PostStateViolation,
            ),
            (
                "wf",
                vec!["windowOpen", "fanOn"],
                "111",
                "fan.on",
                NoEnabledTransition,
            ),
        ] {
            let mut m = baseline().model().clone();
            let reference = Reference::new(id, 1);
            m.rules.push(Rule {
                reference: reference.clone(),
                forbidden: fields.into_iter().map(|s| (s.into(), true)).collect(),
                reason: id.into(),
                recovery_reason: id.into(),
            });
            let mut req = request(bits, cmd, 50);
            req.model = m.reference.clone();
            req.rules.push(reference);
            let policy = automata_core::PolicyProfile {
                model: m.reference.clone(),
                required_rules: req.rules.clone(),
            };
            let d = decide_with(&m, &policy, &req);
            m.rules.reverse();
            req.rules.reverse();
            assert_eq!(d, decide_with(&m, &policy, &req));
            assert_eq!(d.reason_code, expected);
            if expected == RecoveryAllowed {
                assert_eq!(d.violated_rule_ids, ["af", "window-ac"]);
                assert_eq!(d.next_state, Some(state("101")));
                assert_eq!(d.reset, ["acRestMs"]);
            } else {
                assert!(d.next_state.is_none() && d.reset.is_empty());
                if id == "waf" {
                    assert_eq!(d.rule_id.as_deref(), Some("waf"));
                    assert_eq!(d.violated_rule_ids, ["window-ac"]);
                }
            }
        }
    }

    #[test]
    fn ce20_to_ce23_faults_do_not_redefine_the_oracle() {
        let normal = baseline();
        let mut doc = data("core/model.json");
        doc["definition"]["transitions"][2]["guard"]
            .as_array_mut()
            .unwrap()
            .remove(0);
        let missing_window = candidate(&doc);
        for t in [None, Some(180000)] {
            assert_eq!(
                normal.decide(input("100", "ac.on", t)).reason_code,
                "GUARD_NOT_SATISFIED"
            );
            let d = missing_window.decide(input("100", "ac.on", t));
            if t.is_some() {
                assert_eq!(d.reason_code, "POST_STATE_VIOLATION");
                assert_eq!(d.candidate_violations.unwrap(), ["window-ac"]);
            } else {
                assert_eq!(d.reason_code, "INVALID_CLOCK");
            }
        }
        // M5: synthetic deny-all policy. Only 110 is reachable from 010 via the window.
        // The 000 case is injected directly because the first ac.off is already denied.
        let mut locked = normal.model().clone();
        for value in [false, true] {
            locked.rules.push(Rule {
                reference: Reference::new(&format!("block-{value}"), 1),
                forbidden: State::from([("fanOn".into(), value)]),
                reason: "deny all".into(),
                recovery_reason: "unused".into(),
            });
        }
        let policy = automata_core::PolicyProfile {
            model: locked.reference.clone(),
            required_rules: locked.rules.iter().map(|r| r.reference.clone()).collect(),
        };
        for (bits, cmd, elapsed) in [("110", "ac.off", None), ("000", "ac.on", Some(180000))] {
            let i = input(bits, cmd, elapsed);
            let mut req = request(bits, cmd, i.now_ms);
            req.model = policy.model.clone();
            req.rules = policy.required_rules.clone();
            req.clocks = i.clocks.clone();
            assert_eq!(normal.decide(i).outcome, Outcome::Allow);
            assert_eq!(
                decide_with(&locked, &policy, &req).reason_code,
                PostStateViolation
            );
        }
        let mut early = data("core/model.json");
        early["definition"]["transitions"][2]["guard"][1]["minMs"] = json!(179000);
        let wrong = candidate(&early);
        let check = |h: &TimedHome| {
            let mut req = input("000", "ac.on", Some(179999));
            req.now_ms = 180049;
            h.decide(req)
        };
        assert_eq!(check(&normal).outcome, Outcome::Deny);
        assert_eq!(check(&wrong).outcome, Outcome::Allow);
    }
    #[test]
    fn ce26_ce27_reject_changed_binding_or_rule_with_original_reference() {
        for (path, code) in [
            ("/definition/transitions/0/event", "BINDING_MISMATCH"),
            (
                "/definition/rules/0/forbidden/acOn",
                "RULE_CONTENT_MISMATCH",
            ),
        ] {
            let mut d = data("core/model.json");
            if code == "BINDING_MISMATCH" {
                d["definition"]["transitions"][0]["event"] = json!("fan.on");
                d["definition"]["transitions"][1]["event"] = json!("ac.off");
            } else {
                *d.pointer_mut(path).unwrap() = json!(false);
            }
            let e =
                TimedHome::load(d.to_string().as_bytes(), baseline().semantic_hash()).unwrap_err();
            assert_eq!((e.code, e.path.as_str()), (code, path));
        }
    }
    #[test]
    fn timed_history_matches_four_j1_digests_and_refuses_bad_projections() {
        let h = baseline();
        let digest = |v: &Value| h.trace_digest(v.to_string().as_bytes());
        let a = data("j1-examples.json");
        let b = data("j1-traces.json");
        for row in [
            &a["controlled"],
            &b["traces"]["CE12-A"],
            &b["traces"]["CE24"],
            &b["traces"]["CE25"],
        ] {
            let v = &row["history"];
            assert_eq!(digest(v).unwrap(), row["traceDigest"]);
            let mut x = v.clone();
            x["entries"].as_array_mut().unwrap().reverse();
            assert!(digest(&x).is_err());
            let mut x = v.clone();
            x["entries"][1]
                .as_object_mut()
                .unwrap()
                .remove("observedState");
            assert!(digest(&x).is_err());
            let mut x = v.clone();
            x["resetToken"] = json!("forbidden");
            assert!(digest(&x).is_err());
            let mut x = v.clone();
            x["entries"][1]["clockAfter"]["modelResetAt"] = json!(null);
            if x != *v {
                assert_ne!(digest(&x).unwrap(), row["traceDigest"]);
            }
        }
        let mut live = b["traces"]["CE12-A"]["history"].clone();
        live["entries"][1]["evaluatedAt"] = json!("180000100001");
        assert_ne!(digest(&live).unwrap(), b["traces"]["CE12-A"]["traceDigest"]);
        live["entries"][1]["evaluatedAt"] = json!(180000100001_u64);
        assert!(digest(&live).is_err());
        let mut lost = b["traces"]["CE25"]["history"].clone();
        lost["entries"][1]["violatedAfter"] = json!([]);
        assert!(digest(&lost).is_err());
        assert_eq!(
            h.trace_digest(br#"{"runId":"A","runId":"B"}"#)
                .unwrap_err()
                .code,
            "DUPLICATE_KEY"
        );
    }
}
