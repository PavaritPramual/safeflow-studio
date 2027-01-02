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

async fn request(app: &Router, method: &str, suffix: &str, body: &str) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(format!("/api/v1/home/{suffix}"))
        .header("Content-Type", "application/json")
        .body(Body::from(body.to_owned()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 64 * 1024).await.unwrap();
    (status, serde_json::from_slice(&bytes).unwrap())
}

async fn snapshot(app: &Router) -> Value {
    let (status, body) = request(app, "GET", "snapshot", "").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body.as_object().unwrap().len(), 2);
    body
}

fn reset_body(run: &str, token: &str) -> String {
    json!({"expectedRunId":run, "resetToken":token, "requireRequestIds":true}).to_string()
}

#[tokio::test]
async fn controlled_context_cannot_enter_live_http_or_consume_a_reset_token() {
    let app = safeflow_api::router_with_core(|| 0, |_| panic!("invalid request reached Core"));
    let initial = snapshot(&app).await;
    let old = initial["currentRunId"].as_str().unwrap();
    let reset = reset_body(old, "unused");
    let forbidden = [
        ("atMs", json!(50)),
        ("evaluatedAt", json!("900000")),
        ("modelVersion", json!(3)),
        ("clockSource", json!("test")),
        ("groupId", json!("G1")),
        ("inputIndex", json!(1)),
        ("state", json!("000")),
        ("outcome", json!("allow")),
    ];
    for (key, value) in &forbidden {
        let mut forged: Value = serde_json::from_str(&reset).unwrap();
        forged[key] = value.clone();
        assert_eq!(
            request(&app, "POST", "reset", &forged.to_string()).await.0,
            StatusCode::BAD_REQUEST,
            "{key}"
        );
        assert_eq!(snapshot(&app).await, initial);
    }
    let (status, created) = request(&app, "POST", "reset", &reset).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(created["replayed"], false);
    let run = created["createdRunId"].as_str().unwrap();
    let before = snapshot(&app).await;
    let empty = history(&app, run).await;
    let event = event_body(run, "E1", "window.open");
    for (route, payload) in [
        ("commands", command_body(run, "K1", "ac.off")),
        ("events", event.clone()),
    ] {
        for (key, value) in &forbidden {
            let mut forged: Value = serde_json::from_str(&payload).unwrap();
            forged[key] = value.clone();
            assert_eq!(
                request(&app, "POST", route, &forged.to_string()).await.0,
                StatusCode::BAD_REQUEST,
                "{route} {key}"
            );
            assert_eq!(snapshot(&app).await, before);
            assert_eq!(history(&app, run).await, empty);
        }
    }
    assert_eq!(
        request(&app, "POST", "events", &event).await.0,
        StatusCode::OK
    );
    assert_eq!(history(&app, run).await["entries"][0]["sequence"], 1);
}

#[tokio::test]
async fn ce29_recover_lost_reset_without_replacing_a_newer_run() {
    let time = Arc::new(AtomicU64::new(100));
    let clock = time.clone();
    let app = safeflow_api::router(move || clock.load(Ordering::Relaxed));
    let first = snapshot(&app).await;
    let initial = json!({"windowOpen":false,"acOn":true,"fanOn":false,"timeMs":0});
    assert_eq!(first["state"], initial);
    let r0 = first["currentRunId"].as_str().unwrap();
    time.store(125, Ordering::Relaxed);
    let event = event_body(r0, "E1", "window.open");
    assert_eq!(
        request(&app, "POST", "events", &event).await.0,
        StatusCode::OK
    );
    let old = history(&app, r0).await;
    let z1 = reset_body(r0, "Z1");
    let (status, created) = request(&app, "POST", "reset", &z1).await;
    assert_eq!(status, StatusCode::OK);
    let r1 = created["createdRunId"].as_str().unwrap();
    assert_ne!(r0, r1);
    assert_eq!(
        created,
        json!({"createdRunId":r1,"currentRunId":r1,"replayed":false,"isCurrent":true,"state":initial})
    );
    // The client lost this reply. Recover with the same token and no second creation.
    let mut recovered = created.clone();
    recovered["replayed"] = json!(true);
    assert_eq!(
        request(&app, "POST", "reset", &z1).await,
        (StatusCode::OK, recovered)
    );
    let changed = z1.replace("true", "false");
    for (body, code) in [
        (changed, "RESET_TOKEN_CONFLICT"),
        (reset_body(r1, "Z1"), "RESET_TOKEN_CONFLICT"),
        (reset_body(r0, "Z3"), "STALE_RUN"),
    ] {
        assert_eq!(
            request(&app, "POST", "reset", &body).await,
            (StatusCode::CONFLICT, json!({"code":code}))
        );
    }
    assert_eq!(history(&app, r1).await["entries"], json!([]));
    let (status, second) = request(&app, "POST", "reset", &reset_body(r1, "Z2")).await;
    assert_eq!(status, StatusCode::OK);
    let r2 = second["createdRunId"].as_str().unwrap();
    assert_ne!(r2, r1);
    time.store(134, Ordering::Relaxed);
    let open = event_body(r2, "E2", "window.open");
    assert_eq!(
        request(&app, "POST", "events", &open).await.0,
        StatusCode::OK
    );
    assert_eq!(
        request(&app, "POST", "reset", &z1).await,
        (
            StatusCode::OK,
            json!({"createdRunId":r1,"currentRunId":r2,"replayed":true,"isCurrent":false,"state":initial})
        )
    );
    for legacy in ["{}", r#"{"requireRequestIds":true}"#] {
        assert_eq!(
            request(&app, "POST", "reset", legacy).await,
            (StatusCode::CONFLICT, json!({"code":"RESET_TOKEN_REQUIRED"}))
        );
    }
    assert_eq!(
        request(&app, "POST", "commands", &command_body(r1, "K1", "ac.off")).await,
        (StatusCode::CONFLICT, json!({"code":"STALE_RUN"}))
    );
    let now = json!({"windowOpen":true,"acOn":true,"fanOn":false,"timeMs":9});
    assert_eq!(
        request(&app, "GET", "state", "").await,
        (StatusCode::OK, now.clone())
    );
    assert_eq!(snapshot(&app).await, json!({"currentRunId":r2,"state":now}));
    assert_eq!(history(&app, r0).await, old);
    assert_eq!(history(&app, r1).await["entries"], json!([]));
    assert_eq!(
        history(&app, r2).await["entries"].as_array().unwrap().len(),
        1
    );
}

#[tokio::test]
async fn malformed_reset_never_falls_back_to_legacy_or_reserves_a_token() {
    let app = safeflow_api::router(|| 0);
    let before = snapshot(&app).await;
    let run = &before["currentRunId"];
    for bad in [
        json!({"resetToken":"Z"}),
        json!({"expectedRunId":run}),
        json!({"expectedRunId":run,"resetToken":null,"requireRequestIds":true}),
        json!({"expectedRunId":" ","resetToken":"Z","requireRequestIds":true}),
        json!({"expectedRunId":run,"resetToken":" ","requireRequestIds":true}),
        json!({"expectedRunId":run,"resetToken":"Z"}),
        json!({"expectedRunId":run,"resetToken":"Z","requireRequestIds":false}),
        json!({"expectedRunId":run,"resetToken":"Z","requireRequestIds":true,"active":true}),
    ] {
        assert_eq!(
            request(&app, "POST", "reset", &bad.to_string()).await.0,
            StatusCode::BAD_REQUEST,
            "{bad}"
        );
        assert_eq!(snapshot(&app).await, before);
    }
    let z = reset_body(run.as_str().unwrap(), "Z");
    assert_eq!(request(&app, "POST", "reset", &z).await.0, StatusCode::OK);
    assert_eq!(
        request(&app, "POST", "events", r#"{"type":"window.open"}"#)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
    let restarted = safeflow_api::router(|| 0);
    assert_eq!(
        request(&restarted, "POST", "reset", &z).await.0,
        StatusCode::CONFLICT
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn concurrent_resets_have_one_winner_and_one_recoverable_result() {
    let app = safeflow_api::router(|| 0);
    let current = snapshot(&app).await;
    let id = current["currentRunId"].as_str().unwrap();
    let start = Arc::new(tokio::sync::Barrier::new(2));
    let send = |token| {
        let app = app.clone();
        let body = reset_body(id, token);
        let start = start.clone();
        tokio::spawn(async move {
            start.wait().await;
            let reply = request(&app, "POST", "reset", &body).await;
            (body, reply)
        })
    };
    let (a, b) = tokio::join!(send("A"), send("B"));
    let mut replies = [a.unwrap(), b.unwrap()];
    replies.sort_by_key(|(_, (status, _))| *status);
    let [(body, (ok, created)), (_, (conflict, error))] = replies;
    assert_eq!(ok, StatusCode::OK);
    assert_eq!(conflict, StatusCode::CONFLICT);
    assert_eq!(error["code"], "STALE_RUN");
    let (_, recovered) = request(&app, "POST", "reset", &body).await;
    assert_eq!(recovered["replayed"], true);
    assert_eq!(recovered["createdRunId"], created["createdRunId"]);
    assert_eq!(
        snapshot(&app).await["currentRunId"],
        created["createdRunId"]
    );
}

#[tokio::test]
async fn tracked_event_and_command_retries_do_not_rewind_or_add_entries() {
    let time = Arc::new(AtomicU64::new(0));
    let clock = time.clone();
    let app = safeflow_api::router(move || clock.load(Ordering::Relaxed));
    let initial = snapshot(&app).await;
    let start = reset_body(initial["currentRunId"].as_str().unwrap(), "Z1");
    let (_, run) = request(&app, "POST", "reset", &start).await;
    let id = run["createdRunId"].as_str().unwrap();
    let open = event_body(id, "K1", "window.open");
    time.store(10, Ordering::Relaxed);
    let opened = request(&app, "POST", "events", &open).await;
    time.store(20, Ordering::Relaxed);
    let closed = request(
        &app,
        "POST",
        "events",
        &event_body(id, "K2", "window.close"),
    )
    .await;
    time.store(25, Ordering::Relaxed);
    assert_eq!(opened.1["windowOpen"], true);
    assert_eq!(closed.1["windowOpen"], false);
    assert_eq!(request(&app, "POST", "events", &open).await, opened);
    assert_eq!(snapshot(&app).await["state"], closed.1);
    assert_eq!(
        request(&app, "POST", "commands", &command_body(id, "K1", "fan.on"))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let old = history(&app, id).await;
    assert_eq!(old["entries"].as_array().unwrap().len(), 2);
    assert_eq!(old["entries"][1]["sequence"], 2);

    let (_, next) = request(&app, "POST", "reset", &reset_body(id, "Z2")).await;
    let new_id = next["createdRunId"].as_str().unwrap();
    request(
        &app,
        "POST",
        "events",
        &event_body(new_id, "E1", "window.open"),
    )
    .await;
    let cmd = command_body(new_id, "K1", "ac.off");
    time.store(75, Ordering::Relaxed);
    let first = request(&app, "POST", "commands", &cmd).await;
    assert_eq!(first.1["reasonCode"], "RECOVERY_ALLOWED");
    time.store(100, Ordering::Relaxed);
    assert_eq!(request(&app, "POST", "commands", &cmd).await, first);
    // Check the old run before looking up the reused K1 in the new one.
    assert_eq!(
        request(&app, "POST", "events", &open).await.1["code"],
        "STALE_RUN"
    );
    let (_, second) = request(
        &app,
        "POST",
        "commands",
        &command_body(new_id, "K2", "ac.off"),
    )
    .await;
    assert_eq!(second["outcome"], "deny");
    assert_eq!(second["execution"], "skipped");
    let current = history(&app, new_id).await;
    assert_eq!(current["entries"].as_array().unwrap().len(), 3);
    assert_eq!(current["entries"][1], first.1);
    assert_eq!(current["entries"][2], second);
    assert_eq!(history(&app, id).await, old);
}

#[tokio::test]
async fn missing_reset_is_stopped_before_dispatch_and_retry_recovers_the_failure() {
    use safeflow_api::decision::{Decision, DeviceState};
    let time = Arc::new(AtomicU64::new(0));
    let clock = time.clone();
    let app = safeflow_api::router_with_core(
        move || clock.fetch_add(1, Ordering::Relaxed),
        |input| Decision::Allow {
            reason_code: "SCRIPTED_ALLOW",
            reason: "Injected missing reset".into(),
            rule_id: None,
            transition_id: "switch-ac-off".into(),
            violated_rule_ids: vec![],
            reset: vec![],
            next_state: DeviceState {
                ac_on: false,
                ..input.state
            },
        },
    );
    let initial = snapshot(&app).await;
    let (_, run) = request(
        &app,
        "POST",
        "reset",
        &reset_body(initial["currentRunId"].as_str().unwrap(), "start"),
    )
    .await;
    let id = run["createdRunId"].as_str().unwrap();
    let cmd = command_body(id, "K1", "ac.off");
    let reply = request(&app, "POST", "commands", &cmd).await;
    let row = &reply.1;
    assert_eq!(reply.0, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(row["receivedAt"].as_u64().unwrap() + 1, row["evaluatedAt"]);
    assert_eq!(row["outcome"], "allow");
    assert_eq!(row["execution"], "skipped");
    assert_eq!(row["attemptCount"], 0);
    assert_eq!(row["attempts"], json!([]));
    assert_eq!(row["resetConsistency"], false);
    assert_eq!(row["failureReason"], "RESET_DIVERGENCE");
    assert_eq!(row["runStatus"], "halted");
    assert_eq!(row["stateAfter"]["acOn"], true);
    assert_eq!(row["clockBefore"], row["clockAfter"]);
    assert_eq!(request(&app, "POST", "commands", &cmd).await, reply);
    assert_eq!(
        request(&app, "POST", "commands", &command_body(id, "K2", "ac.off"))
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(history(&app, id).await["entries"], json!([row]));
}

async fn tracked_clock() -> (Router, Arc<AtomicU64>, String) {
    let time = Arc::new(AtomicU64::new(100));
    let clock = time.clone();
    let app = safeflow_api::router(move || clock.load(Ordering::Relaxed));
    let first = snapshot(&app).await;
    let start = reset_body(first["currentRunId"].as_str().unwrap(), "start");
    let (_, created) = request(&app, "POST", "reset", &start).await;
    (
        app,
        time,
        created["createdRunId"].as_str().unwrap().to_owned(),
    )
}

#[tokio::test]
async fn ce13_a_rejects_backward_time_even_after_denial_but_allows_recovery_of_old_reply() {
    let (app, time, id) = tracked_clock().await;
    let open = event_body(&id, "E1", "window.open");
    time.store(99, Ordering::Relaxed);
    assert_eq!(
        request(&app, "POST", "events", &open).await.0,
        StatusCode::CONFLICT
    );
    time.store(165, Ordering::Relaxed);
    let first = request(&app, "POST", "events", &open).await;
    time.store(265, Ordering::Relaxed);
    let fan = command_body(&id, "K1", "fan.on");
    let denied = request(&app, "POST", "commands", &fan).await;
    assert_eq!(denied.1["outcome"], "deny");
    let before = history(&app, &id).await;
    let home = snapshot(&app).await;
    time.store(220, Ordering::Relaxed);
    let off = command_body(&id, "K2", "ac.off");
    for (route, body) in [
        ("commands", off.clone()),
        ("events", event_body(&id, "E2", "window.close")),
    ] {
        assert_eq!(
            request(&app, "POST", route, &body).await,
            (StatusCode::CONFLICT, json!({"code":"TIME_REGRESSION"}))
        );
    }
    assert_eq!(request(&app, "POST", "events", &open).await, first);
    assert_eq!(request(&app, "POST", "commands", &fan).await, denied);
    assert_eq!(history(&app, &id).await, before);
    assert_eq!(snapshot(&app).await, home);
    assert_eq!(denied.1["lastProcessedAt"], 165);
    assert_eq!(denied.1["lastStateWriteAt"], 65);
    assert_eq!(denied.1["lastChangeAt"], 65);
    assert_eq!(denied.1["attemptCount"], 0);
    assert_eq!(denied.1["readStatus"], "notRead");
    assert_eq!(denied.1["observedState"], Value::Null);
    time.store(265, Ordering::Relaxed);
    let accepted = request(&app, "POST", "commands", &off).await;
    assert_eq!(accepted.1["sequence"], 3);
    assert_eq!(accepted.1["attemptCount"], 1);
}

#[tokio::test]
async fn tracked_live_keeps_lock_order_and_same_tick_repeat_does_not_reset_again() {
    let (app, time, id) = tracked_clock().await;
    time.store(150, Ordering::Relaxed);
    let first = request(&app, "POST", "commands", &command_body(&id, "K1", "ac.off")).await;
    let second = request(&app, "POST", "commands", &command_body(&id, "K2", "ac.off")).await;
    assert_eq!(first.1["confirmedReset"], json!(["acRestMs"]));
    assert_eq!(second.1["outcome"], "deny");
    assert_eq!(second.1["confirmedReset"], json!([]));
    assert_eq!(second.1["attempts"], json!([]));
    assert_eq!(second.1["clockBefore"], first.1["clockAfter"]);
    assert_eq!(second.1["clockAfter"], first.1["clockAfter"]);
    let window = event_body(&id, "E1", "window.open");
    assert_eq!(
        request(&app, "POST", "events", &window).await.0,
        StatusCode::OK
    );
    let trace = history(&app, &id).await;
    let rows = trace["entries"].as_array().unwrap();
    assert_eq!(rows.len(), 3);
    for (i, row) in rows.iter().enumerate() {
        assert_eq!(row["sequence"], i + 1);
        assert_eq!(row["evaluatedAt"], 50);
    }
    assert_eq!(rows[0], first.1);
    assert_eq!(rows[1], second.1);
    assert_eq!(rows[2]["event"], "window.open");
}

#[tokio::test]
async fn ce14_no_change_updates_write_time_without_moving_change_or_rest_time() {
    let (app, time, id) = tracked_clock().await;
    time.store(150, Ordering::Relaxed);
    let cmd = command_body(&id, "K1", "ac.off");
    let off = request(&app, "POST", "commands", &cmd).await;
    assert_eq!(off.1["attemptCount"], 1);
    assert_eq!(off.1["attempts"][0]["target"], "ac");
    assert_eq!(off.1["clockAfter"]["lastOffObservedMs"], 50);
    assert_eq!(off.1["clockAfter"]["modelResetAtMs"], 50);
    assert_eq!(off.1["confirmedReset"], json!(["acRestMs"]));
    for (ms, key) in [(170, "E1"), (180, "E2")] {
        time.store(ms, Ordering::Relaxed);
        let open = event_body(&id, key, "window.open");
        assert_eq!(
            request(&app, "POST", "events", &open).await.0,
            StatusCode::OK
        );
    }
    let trace = history(&app, &id).await;
    let last = &trace["entries"][2];
    assert_eq!(last["lastProcessedAt"], 80);
    assert_eq!(last["lastStateWriteAt"], 80);
    assert_eq!(last["lastChangeAt"], 70);
    assert_eq!(last["changedAt"], Value::Null);
    assert_eq!(last["clockAfter"], off.1["clockAfter"]);
    assert_eq!(last["attemptCount"], 0);
    assert_eq!(
        last["stateAfter"],
        json!({"windowOpen":true,"acOn":false,"fanOn":false,"timeMs":80})
    );
    let (_, next) = request(&app, "POST", "reset", &reset_body(&id, "fresh")).await;
    let next_id = next["createdRunId"].as_str().unwrap();
    // CE11: a late reply from the prior run cannot write to its successor.
    let late = command_body(&id, "late", "fan.on");
    assert_eq!(
        request(&app, "POST", "commands", &late).await,
        (StatusCode::CONFLICT, json!({"code":"STALE_RUN"}))
    );
    assert_eq!(history(&app, next_id).await["entries"], json!([]));
    let event = event_body(next_id, "E1", "window.close");
    request(&app, "POST", "events", &event).await;
    let fresh = history(&app, next_id).await;
    assert_eq!(
        fresh["entries"][0]["clockAfter"],
        json!({"hasObservedOffHistory":false,"lastOffObservedMs":null,"hasModelReset":false,"modelResetAtMs":null})
    );
    assert_eq!(history(&app, &id).await, trace);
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
async fn commands_record_decision_and_execute_only_the_allowed_command() {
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
                    reason_code: "SCRIPTED_DENY",
                    reason: "Test denial".into(),
                    rule_id: Some("window-ac".into()),
                    transition_id: Some("switch-fan-on".into()),
                    violated_rule_ids: vec!["window-ac".into()],
                },
                HomeCommand::AcOff => Decision::Allow {
                    reason_code: "SCRIPTED_ALLOW",
                    violated_rule_ids: vec![],
                    reset: vec![],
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
    assert_eq!(denied["execution"], "skipped");
    assert!(denied.get("predictedState").is_none());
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
    assert_eq!(allowed["execution"], "applied");
    assert_eq!(allowed["predictedState"], allowed["nextState"]);
    assert_eq!(allowed["observedState"], allowed["predictedState"]);
}

fn unavailable_core() -> Router {
    safeflow_api::router_with_core(
        || 0,
        |_| safeflow_api::decision::Decision::Invalid {
            reason_code: "MODEL_NOT_FOUND",
            reason: "Missing test model".into(),
            rule_id: None,
            transition_id: None,
        },
    )
}

#[tokio::test]
async fn unavailable_core_fails_closed_and_malformed_commands_do_not_enter_history() {
    let app = unavailable_core();
    let (_, run) = request(&app, "POST", "reset", "{}").await;
    let (status, result) = request(&app, "POST", "commands", r#"{"command":"ac.off"}"#).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(result["outcome"], "invalid");
    assert_eq!(result["reasonCode"], "MODEL_NOT_FOUND");
    assert!(result.get("nextState").is_none() && result.get("predictedState").is_none());
    assert_eq!(result["execution"], "skipped");
    assert_eq!(result["stateAfter"], run["state"]);

    let (status, _) = request(&app, "POST", "commands", r#"{"command":"ac.on"}"#).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let history_url = format!("runs/{}", run["runId"].as_str().unwrap());
    let (_, history) = request(&app, "GET", &history_url, "").await;
    assert_eq!(history["entries"], json!([result]));
}

async fn start_experiment(app: &Router) -> String {
    let (status, run) = request(app, "POST", "reset", r#"{"requireRequestIds":true}"#).await;
    assert_eq!(status, StatusCode::OK);
    run["runId"].as_str().unwrap().to_owned()
}

fn event_body(run: &str, id: &str, event: &str) -> String {
    json!({"expectedRunId":run, "requestId":id, "type":event}).to_string()
}

fn command_body(run: &str, id: &str, command: &str) -> String {
    json!({"expectedRunId":run, "requestId":id, "command":command}).to_string()
}

#[tokio::test]
async fn a02_tracked_history_matches_the_core_vector_and_preserves_completed_runs() {
    let clock = Arc::new(AtomicU64::new(100));
    let now = clock.clone();
    let app = safeflow_api::router(move || now.load(Ordering::Relaxed));
    let report: Value = serde_json::from_str(include_str!(
        "../../../packages/automata-core/docs/evidence/a02/result.json"
    ))
    .unwrap();
    let first = snapshot(&app).await;
    let r0 = first["currentRunId"].as_str().unwrap();
    let legacy = history(&app, r0).await;
    for key in ["binding", "traceDigest", "traceSchema"] {
        assert!(legacy.get(key).is_none());
    }
    let (_, created) = request(&app, "POST", "reset", &reset_body(r0, "private")).await;
    let run = created["createdRunId"].as_str().unwrap();
    let empty = history(&app, run).await;
    assert_eq!(empty["binding"]["semanticHash"], report["semanticHash"]);
    assert_eq!(empty["binding"]["governed"], false);
    assert_eq!(empty["traceSchema"], report["schema"]);
    assert_eq!(
        empty["traceDigest"],
        automata_core::evidence::pilot_trace_digest(&[]).unwrap()
    );
    clock.store(112, Ordering::Relaxed);
    let event = event_body(run, "event-id", "window.open");
    assert_eq!(
        request(&app, "POST", "events", &event).await.0,
        StatusCode::OK
    );
    let one = history(&app, run).await;
    assert_ne!(one["traceDigest"], empty["traceDigest"]);
    clock.store(147, Ordering::Relaxed);
    let command = command_body(run, "command-id", "ac.off");
    let reply = request(&app, "POST", "commands", &command).await;
    assert_eq!(reply.0, StatusCode::OK);
    let two = history(&app, run).await;
    assert_eq!(two["traceDigest"], report["traceDigestAB"]);
    assert_ne!(two["traceDigest"], report["traceDigestBA"]);
    assert!(!two.to_string().contains("private"));
    clock.store(170, Ordering::Relaxed);
    assert_eq!(request(&app, "POST", "commands", &command).await, reply);
    assert_eq!(history(&app, run).await, two);
    assert_eq!(
        request(&app, "POST", "reset", &reset_body(run, "next"))
            .await
            .0,
        StatusCode::OK
    );
    assert_eq!(history(&app, run).await, two);
    assert_eq!(history(&app, r0).await, legacy);
}

#[tokio::test]
async fn a02_injected_evaluator_does_not_claim_pilot_identity() {
    let app = safeflow_api::router_with_core(|| 0, |_| panic!("unexpected decision"));
    let initial = snapshot(&app).await;
    let body = reset_body(initial["currentRunId"].as_str().unwrap(), "z");
    let (_, created) = request(&app, "POST", "reset", &body).await;
    let run = history(&app, created["createdRunId"].as_str().unwrap()).await;
    assert!(run["binding"].is_object());
    assert!(run["binding"].get("semanticHash").is_none());
    assert!(run.get("traceDigest").is_none());
    assert!(run.get("traceSchema").is_none());
}

async fn history(app: &Router, run: &str) -> Value {
    let (status, value) = request(app, "GET", &format!("runs/{run}"), "").await;
    assert_eq!(status, StatusCode::OK);
    value
}

#[tokio::test]
async fn strict_run_rejects_stale_incomplete_or_anonymous_writes_before_deciding() {
    let app = safeflow_api::router_with_core(|| 0, |_| panic!("unexpected decision"));
    let old = start_experiment(&app).await;
    let stale = event_body(&old, "window-1", "window.open");
    assert_eq!(
        request(&app, "POST", "events", &stale).await.0,
        StatusCode::OK
    );
    let current = start_experiment(&app).await;
    let before = history(&app, &current).await;
    for (route, body) in [
        ("events", stale),
        ("commands", command_body(&old, "cmd-1", "ac.off")),
    ] {
        assert_eq!(
            request(&app, "POST", route, &body).await.0,
            StatusCode::CONFLICT
        );
    }
    for (route, body) in [
        ("events", r#"{"type":"window.open"}"#),
        ("commands", r#"{"command":"ac.off"}"#),
        ("commands", r#"{"requestId":"x","command":"ac.off"}"#),
        ("events", r#"{"expectedRunId":"x","type":"window.open"}"#),
        (
            "commands",
            r#"{"expectedRunId":null,"requestId":null,"command":"ac.off"}"#,
        ),
        (
            "events",
            r#"{"expectedRunId":"x","requestId":" ","type":"window.open"}"#,
        ),
    ] {
        assert_eq!(
            request(&app, "POST", route, body).await.0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(history(&app, &current).await, before);
    assert_eq!(
        request(&app, "GET", "state", "").await.1,
        before["initialState"]
    );
    assert_eq!(
        history(&app, &old).await["entries"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[tokio::test]
async fn retries_do_not_reapply_events_or_reuse_ids_for_other_actions() {
    let app = unavailable_core();
    let run = start_experiment(&app).await;
    let open = event_body(&run, "event-1", "window.open");
    let original = request(&app, "POST", "events", &open).await;
    assert_eq!(original.0, StatusCode::OK);
    let closed = request(
        &app,
        "POST",
        "events",
        &event_body(&run, "event-2", "window.close"),
    )
    .await;
    assert_eq!(closed.0, StatusCode::OK);
    assert_eq!(request(&app, "POST", "events", &open).await, original);
    for (route, body) in [
        ("events", event_body(&run, "event-1", "window.close")),
        ("commands", command_body(&run, "event-1", "ac.off")),
    ] {
        assert_eq!(
            request(&app, "POST", route, &body).await.0,
            StatusCode::CONFLICT
        );
    }
    let invalid = command_body(&run, "cmd-1", "ac.off");
    let first = request(&app, "POST", "commands", &invalid).await;
    assert_eq!(first.0, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(request(&app, "POST", "commands", &invalid).await, first);
    assert_eq!(request(&app, "GET", "state", "").await, closed);
    let entries = history(&app, &run).await["entries"].take();
    assert_eq!(entries.as_array().unwrap().len(), 3);
    assert_eq!(entries[0]["requestId"], "event-1");
    assert_eq!(entries[2], first.1);
}

#[tokio::test]
async fn h4_adapter_distinguishes_a_retry_from_two_controlled_denials() {
    use safeflow_api::decision::Decision;
    let time = Arc::new(AtomicU64::new(0));
    let clock = time.clone();
    let calls = Arc::new(AtomicU64::new(0));
    let count = calls.clone();
    let app = safeflow_api::router_with_core(
        move || clock.load(Ordering::Relaxed),
        move |_| {
            count.fetch_add(1, Ordering::Relaxed);
            Decision::Deny {
                reason_code: "SCRIPTED_DENY",
                reason: "Controlled denial".into(),
                rule_id: Some("window-ac".into()),
                transition_id: None,
                violated_rule_ids: vec!["window-ac".into()],
            }
        },
    );
    let run = start_experiment(&app).await;
    time.store(25, Ordering::Relaxed);
    let (_, opened) = request(
        &app,
        "POST",
        "events",
        &event_body(&run, "e", "window.open"),
    )
    .await;
    time.store(50, Ordering::Relaxed);
    let cmd = command_body(&run, "h4-1", "fan.on");
    let first = request(&app, "POST", "commands", &cmd).await;
    assert_eq!(first.0, StatusCode::OK);
    time.store(75, Ordering::Relaxed);
    assert_eq!(request(&app, "POST", "commands", &cmd).await, first);
    assert_eq!(
        request(
            &app,
            "POST",
            "commands",
            &command_body(&run, "h4-1", "ac.off")
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    let second = request(
        &app,
        "POST",
        "commands",
        &command_body(&run, "h4-2", "fan.on"),
    )
    .await;
    assert_eq!(second.0, StatusCode::OK);
    assert_eq!(calls.load(Ordering::Relaxed), 2);
    let entries = history(&app, &run).await["entries"].take();
    assert_eq!(entries.as_array().unwrap().len(), 3);
    for (index, ms, id) in [(1, 50, "h4-1"), (2, 75, "h4-2")] {
        assert_eq!(entries[index]["requestId"], id);
        assert_eq!(entries[index]["stateBefore"]["timeMs"], ms);
        assert_eq!(entries[index]["outcome"], "deny");
        assert_eq!(entries[index]["stateAfter"], opened);
        assert_eq!(entries[index]["execution"], "skipped");
    }
    assert_eq!(request(&app, "GET", "state", "").await.1, opened);
}

#[tokio::test]
async fn wrong_prediction_cannot_turn_on_the_fan_and_halts_the_run_until_reset() {
    use safeflow_api::decision::{Decision, DeviceState};
    let app = safeflow_api::router_with_core(
        || 0,
        |input| Decision::Allow {
            reason_code: "SCRIPTED_ALLOW",
            violated_rule_ids: vec![],
            reset: vec![],
            reason: "Deliberate mismatch".into(),
            rule_id: None,
            transition_id: "switch-ac-off".into(),
            next_state: DeviceState {
                ac_on: false,
                fan_on: true,
                ..input.state
            },
        },
    );
    let run = start_experiment(&app).await;
    let cmd = command_body(&run, "off", "ac.off");
    let response = request(&app, "POST", "commands", &cmd).await;
    assert_eq!(response.0, StatusCode::INTERNAL_SERVER_ERROR);
    let result = &response.1;
    assert_eq!(result["outcome"], "allow");
    assert_eq!(result["execution"], "predictionMismatch");
    assert_eq!(result["predictedState"]["fanOn"], true);
    assert_eq!(
        result["observedState"],
        json!({"windowOpen":false,"acOn":false,"fanOn":false})
    );
    assert_eq!(result["stateAfter"]["fanOn"], false);
    assert_eq!(result["stateAfter"]["acOn"], false);
    assert_eq!(request(&app, "POST", "commands", &cmd).await, response);
    for (route, body) in [
        ("events", event_body(&run, "event", "window.open")),
        ("commands", command_body(&run, "other", "fan.on")),
    ] {
        assert_eq!(
            request(&app, "POST", route, &body).await.0,
            StatusCode::CONFLICT
        );
    }
    assert_eq!(
        request(&app, "GET", "state", "").await.1,
        result["stateAfter"]
    );
    let next = start_experiment(&app).await;
    assert_eq!(
        request(
            &app,
            "POST",
            "events",
            &event_body(&next, "event", "window.open")
        )
        .await
        .0,
        StatusCode::OK
    );
    let old = history(&app, &run).await;
    assert_eq!(old["halted"], true);
    assert_eq!(old["entries"], json!([result]));
}

#[tokio::test]
async fn rest_clock_follows_observed_ac_shutdown_and_resets_with_the_run() {
    use safeflow_api::decision::{Decision, DeviceState};
    let time = Arc::new(AtomicU64::new(0));
    let clock = time.clone();
    let app = safeflow_api::router_with_core(
        move || clock.load(Ordering::Relaxed),
        |input| {
            if input.state.ac_on {
                assert_eq!(input.clocks.ac_rest_ms, None);
                return Decision::Allow {
                    reason_code: "SCRIPTED_ALLOW",
                    violated_rule_ids: vec![],
                    reset: vec![],
                    reason: "Controlled shutdown".into(),
                    rule_id: None,
                    transition_id: "switch-ac-off".into(),
                    next_state: DeviceState {
                        ac_on: false,
                        ..input.state
                    },
                };
            }
            assert_eq!(input.clocks.ac_rest_ms, Some(input.time_ms - 50));
            Decision::Deny {
                reason_code: "SCRIPTED_DENY",
                reason: "Already off".into(),
                rule_id: None,
                transition_id: None,
                violated_rule_ids: vec![],
            }
        },
    );
    let run = start_experiment(&app).await;
    time.store(50, Ordering::Relaxed);
    let off = command_body(&run, "off", "ac.off");
    let allowed = request(&app, "POST", "commands", &off).await;
    assert_eq!(allowed.1["execution"], "applied");
    time.store(65, Ordering::Relaxed);
    assert_eq!(request(&app, "POST", "commands", &off).await, allowed);
    assert_eq!(
        request(
            &app,
            "POST",
            "events",
            &event_body(&run, "win", "window.open")
        )
        .await
        .0,
        StatusCode::OK
    );
    for ms in [100, 180049, 180050, 180051] {
        time.store(ms, Ordering::Relaxed);
        let body = command_body(&run, &ms.to_string(), "ac.off");
        assert_eq!(
            request(&app, "POST", "commands", &body).await.1["outcome"],
            "deny"
        );
    }
    let current = start_experiment(&app).await;
    let next = command_body(&current, "off", "ac.off");
    assert_eq!(
        request(&app, "POST", "commands", &next).await.1["execution"],
        "applied"
    );
}

#[tokio::test]
async fn retry_of_real_approval_keeps_the_original_result_and_another_id_rechecks_state() {
    let app = safeflow_api::router(|| 0);
    let run = start_experiment(&app).await;
    let command = command_body(&run, "first", "ac.off");
    let first = request(&app, "POST", "commands", &command).await;
    assert_eq!(first.0, StatusCode::OK);
    assert_eq!(first.1["outcome"], "allow");
    assert_eq!(first.1["reasonCode"], "TRANSITION_ALLOWED");
    assert_eq!(first.1["observedState"]["acOn"], false);
    assert_eq!(request(&app, "POST", "commands", &command).await, first);
    let (status, second) = request(
        &app,
        "POST",
        "commands",
        &command_body(&run, "second", "ac.off"),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(second["outcome"], "deny");
    assert_eq!(second["reasonCode"], "NO_ENABLED_TRANSITION");
    assert_eq!(second["execution"], "skipped");
    assert_eq!(second["stateAfter"], first.1["stateAfter"]);
    assert_eq!(
        history(&app, &run).await["entries"],
        json!([first.1, second])
    );
}
