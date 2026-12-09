use std::sync::{
    Arc,
    atomic::{AtomicU64, Ordering},
};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
};
use serde_json::{Value, json};
use tower::ServiceExt;

async fn request(
    app: &Router,
    method: &str,
    suffix: &str,
    body: &'static str,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api/v1/home/{suffix}"))
        .header("Content-Type", "application/json")
        .body(Body::from(body))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

#[tokio::test]
async fn reset_restarts_time_and_preserves_old_run_history() {
    let time = Arc::new(AtomicU64::new(100));
    let clock = time.clone();
    let app = safeflow_api::router(move || clock.load(Ordering::Relaxed));
    let initial = json!({"windowOpen": false, "acOn": true, "fanOn": false, "timeMs": 0});

    let (status, first) = request(&app, "POST", "reset", "{}").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(first["state"], initial);
    let first_id = first["runId"].as_str().unwrap();
    let history_url = format!("runs/{first_id}");

    time.store(125, Ordering::Relaxed);
    let (status, opened) = request(&app, "POST", "events", r#"{"type":"window.open"}"#).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        opened,
        json!({"windowOpen": true, "acOn": true, "fanOn": false, "timeMs": 25})
    );
    time.store(128, Ordering::Relaxed);
    assert_eq!(
        request(&app, "GET", "state", "").await,
        (StatusCode::OK, opened.clone())
    );

    let (status, second) = request(&app, "POST", "reset", "{}").await;
    assert_eq!(status, StatusCode::OK);
    assert_ne!(first["runId"], second["runId"]);
    assert_eq!(second["state"], initial);

    let (status, history) = request(&app, "GET", &history_url, "").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(history["initialState"], initial);
    assert_eq!(history["entries"].as_array().unwrap().len(), 1);
    assert_eq!(history["entries"][0]["event"], "window.open");
    assert_eq!(history["entries"][0]["source"], "external-event");
    assert_eq!(history["entries"][0]["sequence"], 1);
    assert_eq!(history["entries"][0]["stateBefore"]["timeMs"], 25);
    assert_eq!(history["entries"][0]["stateAfter"], opened);
}

#[tokio::test]
async fn rejects_invalid_events_and_resets_without_mutating_the_run() {
    let app = safeflow_api::router(|| 0);
    let (_, initial) = request(&app, "POST", "reset", "{}").await;
    for body in [
        r#"{"type":"ac.off"}"#,
        r#"{"type":"window.open","timeMs":25}"#,
        "{",
    ] {
        assert_eq!(
            request(&app, "POST", "events", body).await.0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        request(&app, "POST", "reset", "[]").await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(request(&app, "GET", "state", "").await.1, initial["state"]);
    let history_url = format!("runs/{}", initial["runId"].as_str().unwrap());
    assert_eq!(
        request(&app, "GET", &history_url, "").await.1["entries"],
        json!([])
    );
    assert_eq!(
        request(&app, "GET", "runs/unknown", "").await.0,
        StatusCode::NOT_FOUND
    );
}

#[tokio::test]
async fn commands_record_decision_and_apply_only_the_allowed_snapshot() {
    use safeflow_api::decision::{Decision, HomeCommand};

    let time = Arc::new(AtomicU64::new(100));
    let clock = time.clone();
    // Fixed responses exercise only the HTTP adapter and simulator.
    let app = safeflow_api::router_with_core(
        move || clock.load(Ordering::Relaxed),
        |input| {
            assert_eq!(input.model.id, "smart-home");
            assert_eq!(input.rules[0].version, 1);
            assert!(input.state.window_open);
            assert_eq!(input.time_ms, 30);
            match input.command {
                HomeCommand::FanOn => Decision::Deny {
                    reason: "Test denial".into(),
                    rule_id: Some("window-ac".into()),
                    transition_id: Some("switch-fan-on".into()),
                    violated_rule_ids: vec!["window-ac".into()],
                },
                HomeCommand::AcOff => Decision::Allow {
                    reason: "Test approval".into(),
                    rule_id: Some("window-ac".into()),
                    transition_id: "switch-ac-off".into(),
                    next_state: safeflow_api::decision::DeviceState {
                        ac_on: false,
                        ..input.state
                    },
                },
            }
        },
    );

    let (_, run) = request(&app, "POST", "reset", "{}").await;
    time.store(125, Ordering::Relaxed);
    let (_, opened) = request(&app, "POST", "events", r#"{"type":"window.open"}"#).await;
    time.store(130, Ordering::Relaxed);

    let (status, denied) = request(&app, "POST", "commands", r#"{"command":"fan.on"}"#).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(denied["outcome"], "deny");
    assert_eq!(denied["stateBefore"]["timeMs"], 30);
    assert_eq!(denied["stateAfter"], opened);
    assert_eq!(denied["violatedRuleIds"], json!(["window-ac"]));

    let (status, allowed) = request(&app, "POST", "commands", r#"{"command":"ac.off"}"#).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(allowed["outcome"], "allow");
    assert_eq!(allowed["transitionId"], "switch-ac-off");
    assert_eq!(
        allowed["nextState"],
        json!({"windowOpen":true,"acOn":false,"fanOn":false})
    );
    let (_, state) = request(&app, "GET", "state", "").await;
    assert_eq!(state, allowed["stateAfter"]);
    assert_eq!(state["acOn"], false);
    assert_eq!(allowed["runId"], run["runId"]);

    let history_url = format!("runs/{}", run["runId"].as_str().unwrap());
    let (_, history) = request(&app, "GET", &history_url, "").await;
    assert_eq!(history["entries"][1], denied);
    assert_eq!(history["entries"][2], allowed);
    assert_eq!(allowed["sequence"], 3);
}

#[tokio::test]
async fn unavailable_core_fails_closed_and_malformed_commands_do_not_enter_history() {
    let app = safeflow_api::router(|| 0);
    let (_, run) = request(&app, "POST", "reset", "{}").await;
    let (status, result) = request(&app, "POST", "commands", r#"{"command":"ac.off"}"#).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(result["outcome"], "invalid");
    assert_eq!(result["stateAfter"], run["state"]);

    let (status, _) = request(&app, "POST", "commands", r#"{"command":"ac.on"}"#).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let history_url = format!("runs/{}", run["runId"].as_str().unwrap());
    let (_, history) = request(&app, "GET", &history_url, "").await;
    assert_eq!(history["entries"], json!([result]));
}
