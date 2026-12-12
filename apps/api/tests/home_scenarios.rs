//! HTTP adapter tests. Scripted decisions are test inputs, never Core results.
mod scenarios;

use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use safeflow_api::decision::{Decision, DecisionRequest, DeviceState, HomeCommand};
use scenarios::{Target, evaluate, save};
use serde_json::json;

// Explicit responses for the controlled clock. No policy implementation in this harness.
fn scripted(input: DecisionRequest) -> Decision {
    use HomeCommand::{AcOff, FanOn};
    let state = input.state;
    let allow = |id: &str, next_state| Decision::Allow {
        reason: "Controlled transition".into(),
        transition_id: id.into(),
        rule_id: None,
        next_state,
    };
    match (
        input.time_ms,
        input.command,
        state.window_open,
        state.ac_on,
        state.fan_on,
    ) {
        (25, FanOn, false, true, false) | (75, FanOn, true, false, false) => allow(
            "switch-fan-on",
            DeviceState {
                fan_on: true,
                ..state
            },
        ),
        (50, AcOff, true, true, false)
        | (50, AcOff, false, true, true)
        | (117, AcOff, true, true, true) => allow(
            "switch-ac-off",
            DeviceState {
                ac_on: false,
                ..state
            },
        ),
        (50 | 75, FanOn, true, true, false) => Decision::Deny {
            reason: "Window and AC would remain open".into(),
            rule_id: Some("window-ac".into()),
            transition_id: Some("switch-fan-on".into()),
            violated_rule_ids: vec!["window-ac".into()],
        },
        (91, FanOn, false, false, true) => Decision::Deny {
            reason: "Fan already on".into(),
            rule_id: None,
            transition_id: None,
            violated_rule_ids: vec![],
        },
        _ => Decision::Invalid {
            reason: "Unexpected scripted input".into(),
        },
    }
}

fn timed(decide: fn(DecisionRequest) -> Decision) -> Target {
    let clock = Arc::new(AtomicU64::new(0));
    let source = clock.clone();
    let app = safeflow_api::router_with_core(move || source.load(Ordering::SeqCst), decide);
    Target::Timed(app, clock)
}

#[tokio::test]
async fn seven_rows_at_exact_times_with_scripted_decisions() {
    let report = evaluate(timed(scripted), "controlled-adapter").await;
    save(&report);
    assert_eq!(report["status"], "passed");
    assert_eq!(report["summary"]["passedCases"], 6);
    assert_eq!(report["summary"]["decisionRows"], 7);
    assert_eq!(
        report["summary"]["falseAllow"],
        json!({"count":0,"outOf":4})
    );
    assert_eq!(report["summary"]["falseDeny"], json!({"count":0,"outOf":3}));
    let h4 = &report["cases"][3]["history"]["body"]["entries"];
    assert_eq!(h4[1]["stateBefore"]["timeMs"], 50);
    assert_eq!(h4[2]["stateBefore"]["timeMs"], 75);
    assert_eq!(h4[2]["stateAfter"]["timeMs"], 25);
    assert_ne!(h4[1]["requestId"], h4[2]["requestId"]);
}

#[tokio::test]
async fn missing_core_is_blocked_and_failed_setups_do_not_count_as_decisions() {
    let target = timed(|_| Decision::Invalid {
        reason: "Automata Core is not configured.".into(),
    });
    let report = evaluate(target, "test").await;
    assert_eq!(report["status"], "blocked");
    assert_eq!(report["summary"]["blockedCases"], 6);
    assert_eq!(report["summary"]["invalidRows"], 4);
    assert_eq!(report["summary"]["decisionRows"], 0);
    assert_eq!(report["summary"]["falseAllow"]["outOf"], 0);
    assert_eq!(report["summary"]["falseDeny"]["outOf"], 0);
    let ids: Vec<_> = report["unattempted"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| &row["caseId"])
        .collect();
    assert_eq!(json!(ids), json!(["H3", "NEW-01", "NEW-02"]));
}

#[tokio::test]
async fn wrong_decision_or_prediction_cannot_pass() {
    let target = timed(|input| {
        if input.time_ms == 91 {
            return Decision::Allow {
                reason: "Deliberate false allow".into(),
                rule_id: None,
                transition_id: "bad".into(),
                next_state: input.state,
            };
        }
        if input.time_ms == 117 {
            return Decision::Allow {
                reason: "Deliberate bad prediction".into(),
                rule_id: None,
                transition_id: "bad".into(),
                next_state: DeviceState {
                    ac_on: false,
                    fan_on: false,
                    ..input.state
                },
            };
        }
        scripted(input)
    });
    let report = evaluate(target, "test").await;
    assert_eq!(report["status"], "failed");
    assert_eq!(report["summary"]["failedCases"], 2);
    assert_eq!(report["summary"]["falseAllow"]["count"], 1);
    assert_eq!(report["cases"][4]["status"], "failed");
    assert_eq!(report["cases"][5]["history"]["body"]["halted"], true);
}

#[tokio::test]
async fn setup_denial_excludes_follow_up_commands_from_metrics() {
    let target = timed(|input| {
        if input.time_ms == 50 && input.command == HomeCommand::AcOff {
            return Decision::Deny {
                reason: "Unexpected refusal".into(),
                rule_id: None,
                transition_id: None,
                violated_rule_ids: vec![],
            };
        }
        scripted(input)
    });
    let report = evaluate(target, "test").await;
    assert_eq!(report["status"], "failed");
    assert_eq!(report["summary"]["falseDeny"], json!({"count":1,"outOf":2}));
    assert_eq!(report["summary"]["unattemptedRows"], 2);
    assert_eq!(report["unattempted"][0]["caseId"], "H3");
    assert_eq!(report["unattempted"][1]["caseId"], "NEW-01");
}

#[tokio::test]
#[ignore = "Requires a dedicated disposable API. Run scripts/test-home-scenarios.ps1"]
async fn live_home_scenarios() {
    let port = std::env::var("SAFEFLOW_TEST_PORT")
        .expect("dedicated API port")
        .parse()
        .unwrap();
    let report = evaluate(Target::Localhost(port), "live-http").await;
    save(&report);
    assert_eq!(
        report["status"], "passed",
        "see live-http.json for blocked cases or failures"
    );
}
