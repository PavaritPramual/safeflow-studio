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
