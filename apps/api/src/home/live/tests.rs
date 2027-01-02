//! HTTP over an ephemeral loopback listener. Only the clock and scheduling
//! are test-controlled. The router, Core, simulator and reset path are real.
use super::*;
use crate::strict_json;
use axum::{
    body::{Body, to_bytes},
    http::Request as HttpRequest,
};
use hyper::client::conn::http1;
use hyper_util::rt::TokioIo;
use std::{collections::VecDeque, time::Duration};
use tokio::sync::Notify;
use tokio::{
    net::{TcpListener, TcpStream},
    time::timeout,
};

const MS: u128 = NS_PER_MS;
const WAIT: Duration = Duration::from_secs(5);
const J1_TRACES: &str = include_str!("../../../../../docs/experiments/0.4.0/j1-traces.json");

struct Server {
    port: u16,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

impl Server {
    async fn start(router: Router) -> Self {
        let socket = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = socket.local_addr().unwrap().port();
        let task = tokio::spawn(async move { axum::serve(socket, router).await.unwrap() });
        Self { port, task }
    }

    async fn call(&self, path: &str, body: Value, expected: u16) -> Value {
        let payload = (!body.is_null()).then(|| body.to_string());
        self.raw(&format!("/api/experimental/live/{path}"), payload, expected)
            .await
    }

    async fn raw(&self, path: &str, body: Option<String>, expected: u16) -> Value {
        timeout(WAIT, async {
            let socket = TcpStream::connect(("127.0.0.1", self.port)).await.unwrap();
            let (mut sender, connection) = http1::handshake(TokioIo::new(socket)).await.unwrap();
            tokio::spawn(connection);
            let request = HttpRequest::builder()
                .uri(path)
                .method(if body.is_none() { "GET" } else { "POST" })
                .header("Host", "localhost")
                .header("Content-Type", "application/json")
                .body(Body::from(body.unwrap_or_default()))
                .unwrap();
            let response = sender.send_request(request).await.unwrap();
            let status = response.status().as_u16();
            let bytes = to_bytes(Body::new(response.into_body()), 128 * 1024)
                .await
                .unwrap();
            assert_eq!(
                status,
                expected,
                "{path}: {}",
                String::from_utf8_lossy(&bytes)
            );
            strict_json::parse(bytes).unwrap()
        })
        .await
        .expect("HTTP timeout")
    }

    async fn reset(&self, token: &str) -> String {
        let old = self.call("snapshot", Value::Null, 200).await;
        let reply = self.call("reset",json!({"expectedRunId":old["currentRunId"],"resetToken":token,"requireRequestIds":true}),200).await;
        assert_eq!(reply["replayed"], false);
        reply["createdRunId"].as_str().unwrap().to_owned()
    }

    async fn history(&self, run: &str) -> Value {
        self.call(&format!("runs/{run}"), Value::Null, 200).await
    }

    async fn command(&self, run: &str, id: &str, op: &str) -> Value {
        self.call("commands", command_body(run, id, op), 200).await
    }

    async fn event(&self, run: &str, id: &str, event: &str) -> Value {
        self.call(
            "events",
            json!({"expectedRunId":run,"requestId":id,"type":event}),
            200,
        )
        .await
    }
}

fn command_body(run: &str, id: &str, op: &str) -> Value {
    json!({"expectedRunId":run,"requestId":id,"command":op})
}

// A nonzero, non-integral origin catches accidental use of process-relative ms.
const ORIGIN: u128 = 97_123_456;
fn scripted(samples: &[u128]) -> Clock {
    let times = std::sync::Mutex::new(VecDeque::from(samples.to_vec()));
    Clock::Test {
        read: Box::new(move || {
            ORIGIN
                + times
                    .lock()
                    .unwrap()
                    .pop_front()
                    .expect("unplanned time read")
        }),
        gate: None,
    }
}

async fn experiment(clock: Clock) -> (Server, String) {
    let server = Server::start(build(clock).unwrap()).await;
    let run = server.reset("start").await;
    (server, run)
}

fn check_open(entry: &Value, expected: &str, before: &str, after: &str, elapsed_ms: u64) {
    assert_eq!(entry["stateBefore"], before);
    assert_eq!(entry["stateAfter"], after);
    assert_eq!(entry["elapsedMs"], elapsed_ms);
    assert_eq!(entry["referenceElapsedNs"], entry["elapsedNs"]);
    assert_eq!(entry["unit"], "ns");
    assert_eq!(entry["clockSource"], "test");
    assert_eq!(entry["outcome"], expected);
    assert_eq!(entry["evaluatedTransitionId"], "switch-ac-on");
    assert_eq!(entry["clockBefore"], entry["clockAfter"]);
    assert_eq!(entry["confirmedReset"], json!([]));
    if expected == "deny" {
        assert_eq!(entry["reasonCode"], "GUARD_NOT_SATISFIED");
        assert_eq!(entry["execution"], "skipped");
        assert_eq!(entry["attemptCount"], 0);
        assert_eq!(entry["observedAt"], Value::Null);
        assert_eq!(entry["changedAt"], Value::Null);
    } else {
        assert_eq!(entry["execution"], "applied");
        assert_eq!(entry["attemptCount"], 1);
        assert_eq!(entry["observedState"], after);
    }
}

#[tokio::test]
async fn ce12_a_subtracts_before_flooring_and_matches_j1_projection() {
    let (api, run) = experiment(scripted(&[
        0,
        0,
        0,
        0,
        900_000,
        900_000,
        180_000_100_000,
        180_000_100_000,
    ]))
    .await;
    let off = api.command(&run, "K1", "ac.off").await;
    let on = api.command(&run, "K2", "ac.on").await;
    check_open(&on, "deny", "000", "000", 179999);
    assert_eq!(on["elapsedNs"], "179999200000");
    assert_eq!(off["clockBefore"]["lastOffObservedAt"], Value::Null);
    let samples: Value = strict_json::parse(J1_TRACES).unwrap();
    let expected = &samples["traces"]["CE12-A"]["history"]["entries"];
    for (index, actual) in [&off, &on].iter().enumerate() {
        for key in [
            "sequence",
            "receivedAt",
            "evaluatedAt",
            "changedAt",
            "observedAt",
            "clockBefore",
            "clockAfter",
            "elapsedNs",
            "elapsedMs",
            "stateBefore",
            "stateAfter",
            "outcome",
            "execution",
            "readStatus",
            "confirmedReset",
            "attemptCount",
            "reasonCode",
        ] {
            assert_eq!(
                actual.get(key),
                expected[index].get(key),
                "CE12-A {index} {key}"
            );
        }
    }
    let recorded = api.history(&run).await;
    assert_eq!(recorded["entries"], json!([off, on]));
    assert_eq!(recorded["integerTraceComparison"], "Incomparable");
    assert_eq!(recorded["modelRevision"], 2);
    assert_eq!(recorded["eligibleForActivation"], false);
}

#[tokio::test]
async fn ce12_b_wait_crosses_boundary_and_retry_reuses_reply() {
    let gate = Arc::new(ReceiptGate {
        hold_first: true,
        ..Default::default()
    });
    let mut clock = scripted(&[
        0,
        0,
        50 * MS,
        50 * MS,
        50 * MS,
        50 * MS,
        180049 * MS,
        180050 * MS,
        180050 * MS,
        180050 * MS,
        180055 * MS,
        180056 * MS,
    ]);
    if let Clock::Test { gate: slot, .. } = &mut clock {
        *slot = Some(gate.clone());
    }
    let (api, run) = experiment(clock).await;
    let closing = api.command(&run, "K1", "ac.off");
    let opening = async {
        timeout(WAIT, gate.held.notified())
            .await
            .expect("K1 never held the lock");
        api.command(&run, "K2", "ac.on").await
    };
    let release = async {
        timeout(WAIT, gate.received.notified())
            .await
            .expect("K2 never contended");
        gate.resume.notify_one();
    };
    let (off, on, ()) = tokio::join!(closing, opening, release);
    assert_eq!(off["changedAt"], "50000000");
    assert_eq!(on["sequence"], 2);
    check_open(&on, "allow", "000", "010", 180000);
    assert_eq!(on["receivedAt"], "180049000000");
    assert_eq!(on["evaluatedAt"], "180050000000");
    assert_eq!(api.command(&run, "K2", "ac.on").await, on);
    api.call("commands", command_body(&run, "K2", "ac.off"), 409)
        .await;
    assert_eq!(
        api.history(&run).await["entries"].as_array().unwrap().len(),
        2
    );
}

#[tokio::test]
async fn ce12_c_readback_does_not_replace_device_change_time() {
    let (api, run) = experiment(scripted(&[
        0,
        0,
        50 * MS,
        50 * MS,
        52 * MS,
        55 * MS,
        180050 * MS,
        180050 * MS,
    ]))
    .await;
    let off = api.command(&run, "K1", "ac.off").await;
    assert_eq!(off["evaluatedAt"], "50000000");
    assert_eq!(off["changedAt"], "52000000");
    assert_eq!(off["observedAt"], "55000000");
    assert_eq!(
        off["clockAfter"],
        json!({"lastOffObservedAt":"52000000","modelResetAt":"52000000"})
    );
    assert_eq!(off["confirmedReset"], json!(["acRestMs"]));
    let on = api.command(&run, "K2", "ac.on").await;
    check_open(&on, "deny", "000", "000", 179998);
    assert_eq!(on["clockBefore"], off["clockAfter"]);
}

// B holds K1's lock after publication until K2 contends. D pauses K3
// before acquisition so a later event can complete on a separate socket.
#[derive(Default)]
pub(super) struct ReceiptGate {
    hold_first: bool,
    held: Notify,
    received: Notify,
    resume: Notify,
}

impl ReceiptGate {
    pub(super) async fn before_unlock(&self, stamp: u128) {
        if self.hold_first && stamp == ORIGIN + 50 * MS {
            self.held.notify_one();
            timeout(WAIT, self.resume.notified())
                .await
                .expect("missing K1 release");
        }
    }

    pub(super) async fn after_receipt(&self, stamp: u128, app: &App) {
        if stamp == ORIGIN + 180049 * MS {
            if self.hold_first {
                assert!(app.store.try_lock().is_err(), "K2 must wait for K1");
                self.received.notify_one();
                return;
            }
            self.received.notify_one();
            timeout(WAIT, self.resume.notified())
                .await
                .expect("missing release");
        }
    }
}

#[tokio::test]
async fn ce12_d_later_event_wins_lock_while_on_request_is_in_flight() {
    let gate = Arc::new(ReceiptGate::default());
    let mut clock = scripted(&[
        0,
        0,
        50 * MS,
        50 * MS,
        50 * MS,
        50 * MS,
        180049 * MS,
        180050 * MS,
        180050 * MS,
        180051 * MS,
        180052 * MS,
        180052 * MS,
        180053 * MS,
    ]);
    if let Clock::Test { gate: slot, .. } = &mut clock {
        *slot = Some(gate.clone());
    }
    let (api, run) = experiment(clock).await;
    let api = Arc::new(api);
    api.command(&run, "K1", "ac.off").await;
    let opening = tokio::spawn({
        let api = api.clone();
        let run = run.clone();
        async move { api.command(&run, "K3", "ac.on").await }
    });
    timeout(WAIT, gate.received.notified())
        .await
        .expect("missing K3");
    let event = api.event(&run, "K2", "window.open").await;
    assert_eq!(event["stateAfter"], "100");
    gate.resume.notify_one();
    let on = opening.await.unwrap();
    check_open(&on, "deny", "100", "100", 180001);
    assert_eq!(on["sequence"], 3);
    assert_eq!(on["receivedAt"], "180049000000");
    assert_eq!(on["evaluatedAt"], "180051000000");
    api.event(&run, "K4", "window.close").await;
    assert_eq!(api.command(&run, "K3", "ac.on").await, on);
    assert_eq!(api.call("snapshot", Value::Null, 200).await["state"], "000");
    let history = api.history(&run).await;
    assert_eq!(history["entries"][1], event);
    assert_eq!(history["entries"][2], on);
    assert_eq!(history["entries"].as_array().unwrap().len(), 4);
}

#[tokio::test]
async fn exact_ns_beyond_js_safe_integer_and_one_ns_boundary() {
    let off = (1u128 << 53) + 19;
    let edge = off + 180000 * MS;
    let (api, run) = experiment(scripted(&[
        0,
        0,
        off,
        off,
        off,
        off,
        edge - 1,
        edge - 1,
        edge,
        edge,
        edge,
        edge,
    ]))
    .await;
    let closed = api.command(&run, "first", "ac.off").await;
    assert_eq!(closed["changedAt"], off.to_string());
    let early = api.command(&run, "early", "ac.on").await;
    assert_eq!(early["elapsedNs"], "179999999999");
    check_open(&early, "deny", "000", "000", 179999);
    let exact = api.command(&run, "edge", "ac.on").await;
    assert_eq!(exact["elapsedNs"], "180000000000");
    check_open(&exact, "allow", "000", "010", 180000);
}

#[tokio::test]
async fn time_regression_never_commits_a_partial_step_or_claims_the_id() {
    let (api, run) = experiment(scripted(&[
        0,
        0,
        30,
        29,
        30,
        30,
        29,
        31,
        30,
        30,
        31,
        30,
        (MAX_MS as u128 + 1) * MS,
        30,
        30,
        31,
        32,
    ]))
    .await;
    let before = api.call("snapshot", Value::Null, 200).await;
    let payload = command_body(&run, "K1", "ac.off");
    for code in [
        "TIME_REGRESSION",
        "TIME_REGRESSION",
        "TIME_REGRESSION",
        "TIME_OUT_OF_RANGE",
    ] {
        assert_eq!(
            api.call("commands", payload.clone(), 409).await["code"],
            code
        );
        assert_eq!(api.call("snapshot", Value::Null, 200).await, before);
    }
    let applied = api.command(&run, "K1", "ac.off").await;
    assert_eq!(applied["sequence"], 1);
    assert_eq!(applied["clockAfter"]["lastOffObservedAt"], "31");
}

#[tokio::test]
async fn ce13_and_ce14_live_reject_rollback_and_keep_no_change_distinct() {
    let (api, run) = experiment(scripted(&[
        0,
        0,
        65 * MS,
        65 * MS,
        165 * MS,
        165 * MS,
        120 * MS,
        120 * MS,
        170 * MS,
        200 * MS,
        250 * MS,
        250 * MS,
        250 * MS,
        250 * MS,
        270 * MS,
        270 * MS,
        280 * MS,
        280 * MS,
    ]))
    .await;
    api.event(&run, "E1", "window.open").await;
    let denied = api.command(&run, "K1", "fan.on").await;
    assert_eq!(denied["outcome"], "deny");
    assert_eq!(
        api.call("commands", command_body(&run, "K2", "ac.off"), 409)
            .await["code"],
        "TIME_REGRESSION"
    );
    assert_eq!(api.command(&run, "K1", "fan.on").await, denied);
    let snapshot = api.call("snapshot", Value::Null, 200).await;
    assert_eq!(snapshot["state"], "110");
    assert_eq!(snapshot["sequence"], 2);
    assert_eq!(snapshot["lastProcessedAt"], "165000000");

    let fresh = api.reset("fresh").await;
    api.command(&fresh, "K1", "ac.off").await;
    api.event(&fresh, "E1", "window.open").await;
    let repeated = api.event(&fresh, "E2", "window.open").await;
    assert_eq!(repeated["stateAfter"], "100");
    assert_eq!(repeated["changedAt"], Value::Null);
    assert_eq!(repeated["lastStateWriteAt"], "80000000");
    assert_eq!(repeated["lastChangeAt"], "70000000");
    assert_eq!(repeated["clockAfter"]["lastOffObservedAt"], "50000000");
    assert_eq!(repeated["clockAfter"]["modelResetAt"], "50000000");
}

#[tokio::test]
async fn only_server_selects_clock_origin_model_and_mode() {
    let api = Server::start(build(scripted(&[0, 1, 10, 10, 10, 10, 10])).unwrap()).await;
    let boot = api.call("snapshot", Value::Null, 200).await;
    let original = boot["currentRunId"].as_str().unwrap();
    assert_eq!(
        api.call("commands", command_body(original, "K1", "ac.off"), 409)
            .await["code"],
        "RESET_TOKEN_REQUIRED"
    );
    let reset = json!({"expectedRunId":original,"resetToken":"Z","requireRequestIds":true});
    for key in [
        "receivedAt",
        "evaluatedAt",
        "changedAt",
        "observedAt",
        "modelVersion",
        "mode",
        "clockSource",
        "state",
    ] {
        let mut extra = reset.clone();
        extra[key] = json!("0");
        api.call("reset", extra, 400).await;
    }
    assert_eq!(api.call("snapshot", Value::Null, 200).await, boot);
    let run = api.reset("Z").await;
    for key in [
        "atMs",
        "inputIndex",
        "groupId",
        "evaluatedAt",
        "modelVersion",
        "clockSource",
        "state",
        "outcome",
    ] {
        let mut forged = command_body(&run, "K1", "ac.off");
        forged[key] = json!("0");
        api.call("commands", forged, 400).await;
        let mut event = json!({"expectedRunId":run,"requestId":"E1","type":"window.open"});
        event[key] = json!("0");
        api.call("events", event, 400).await;
    }
    api.call("events", command_body(&run, "K1", "ac.off"), 400)
        .await;
    assert_eq!(api.history(&run).await["entries"], json!([]));
    let reply = api.command(&run, "K1", "ac.off").await;
    assert_eq!(reply["sequence"], 1);
    assert_eq!(reply["clockAfter"]["modelResetAt"], "0");
}

#[test]
fn j1_rejects_duplicate_attempt_ordinal_in_nested_history_arrays() {
    let modified = J1_TRACES.replacen(r#""ordinal":"#, r#""\u006frdinal":2,"ordinal":"#, 1);
    assert_ne!(modified, J1_TRACES);
    let err = strict_json::parse::<Value>(modified).unwrap_err();
    assert!(err.to_string().contains("duplicate JSON key"), "{err}");
}

#[test]
fn time_fixture_agrees_with_the_j1_definition_except_for_its_identity() {
    // Do not silently run CE12 against different guards when T2 lands.
    let mut earlier: Value = strict_json::parse(include_str!(
        "../../../../../docs/experiments/0.3.0/core/models/TIME.json"
    ))
    .unwrap();
    let mut planned: Value = strict_json::parse(include_str!(
        "../../../../../docs/experiments/0.4.0/core/model.json"
    ))
    .unwrap();
    for (doc, revision, profile, schema) in [
        (
            &mut earlier,
            2,
            "home-timed-fixture",
            "safeflow.model/0.3-draft.1",
        ),
        (&mut planned, 3, "home-timed", "safeflow.model/0.4-draft.1"),
    ] {
        let def = doc["definition"].as_object_mut().unwrap();
        assert_eq!(def.remove("schemaVersion"), Some(json!(schema)));
        assert_eq!(def.remove("profile"), Some(json!(profile)));
        assert_eq!(
            def.get_mut("model")
                .unwrap()
                .as_object_mut()
                .unwrap()
                .remove("revision"),
            Some(json!(revision))
        );
    }
    assert_eq!(earlier["definition"], planned["definition"]);
}

#[tokio::test]
async fn concurrent_retries_do_not_apply_the_same_request_twice() {
    let api = Server::start(router().unwrap()).await;
    let run = api.reset("Z").await;
    let (first, second) = tokio::join!(
        api.command(&run, "K", "ac.off"),
        api.command(&run, "K", "ac.off")
    );
    assert_eq!(first, second);
    assert_eq!(first["attemptCount"], 1);
    assert_eq!(api.history(&run).await["entries"], json!([first]));
    api.call(
        "events",
        json!({"expectedRunId":run,"requestId":"K","type":"window.open"}),
        409,
    )
    .await;
    assert_eq!(api.call("snapshot", Value::Null, 200).await["sequence"], 1);
}

#[tokio::test]
async fn repeat_off_does_not_restart_rest_or_clear_the_previous_clock() {
    let (api, run) = experiment(scripted(&[
        0,
        0,
        0,
        0,
        0,
        0,
        10 * MS,
        10 * MS,
        180000 * MS,
        180000 * MS,
        180000 * MS,
        180000 * MS,
    ]))
    .await;
    let first = api.command(&run, "K1", "ac.off").await;
    assert_eq!(first["elapsedNs"], Value::Null);
    let repeated = api.command(&run, "K2", "ac.off").await;
    assert_eq!(repeated["outcome"], "deny");
    assert_eq!(repeated["clockAfter"], first["clockAfter"]);
    assert_eq!(repeated["attemptCount"], 0);
    let on = api.command(&run, "K3", "ac.on").await;
    check_open(&on, "allow", "000", "010", 180000);
}

#[tokio::test]
async fn real_monotonic_source_reset_replay_and_stale_requests() {
    let api = Server::start(router().unwrap()).await;
    let old = api.call("snapshot", Value::Null, 200).await;
    let first = api.reset("Z1").await;
    let off = api.command(&first, "K1", "ac.off").await;
    assert_eq!(off["clockSource"], "monotonic");
    let timestamps = ["receivedAt", "evaluatedAt", "changedAt", "observedAt"]
        .map(|key| off[key].as_str().unwrap().parse::<u128>().unwrap());
    assert!(timestamps.is_sorted());
    let on = api.command(&first, "K2", "ac.on").await;
    let elapsed = on["evaluatedAt"].as_str().unwrap().parse::<u128>().unwrap() - timestamps[2];
    assert_eq!(on["elapsedNs"], elapsed.to_string());
    assert_eq!(on["elapsedMs"], (elapsed / MS) as u64);
    let next = api.reset("Z2").await;
    let token =
        json!({"expectedRunId":old["currentRunId"],"resetToken":"Z1","requireRequestIds":true});
    let replay = api.call("reset", token, 200).await;
    assert_eq!(replay["replayed"], true);
    assert_eq!(replay["isCurrent"], false);
    assert_eq!(replay["createdRunId"], first);
    assert_eq!(replay["currentRunId"], next);
    assert_eq!(
        api.call("commands", command_body(&first, "K1", "ac.off"), 409)
            .await["code"],
        "STALE_RUN"
    );
    let snapshot = api.call("snapshot", Value::Null, 200).await;
    assert_eq!(snapshot["clock"]["modelResetAt"], Value::Null);
    assert_eq!(snapshot["state"], "010");
    assert_eq!(api.history(&first).await["entries"], json!([off, on]));
    assert_eq!(api.history(&next).await["entries"], json!([]));
}

#[tokio::test]
async fn strict_json_precedes_reset_dispatch_and_retry_in_both_routers() {
    let api = Server::start(crate::router(|| 0).merge(router().unwrap())).await;
    for base in ["/api/v1/home", "/api/experimental/live"] {
        let snapshot = format!("{base}/snapshot");
        let before = api.raw(&snapshot, None, 200).await;
        let reset = format!("{base}/reset");
        let body = json!({"expectedRunId":before["currentRunId"],"resetToken":"T","requireRequestIds":true}).to_string();
        for duplicate in [
            r#""resetToken":"x""#,
            r#""expectedRunId":"x""#,
            r#""requireRequestIds":false"#,
        ] {
            api.raw(&reset, Some(format!("{{{duplicate},{}", &body[1..])), 400)
                .await;
            assert_eq!(api.raw(&snapshot, None, 200).await, before);
        }
        let created = api.raw(&reset, Some(body), 200).await;
        assert_eq!(created["replayed"], false);
        let run = created["createdRunId"].as_str().unwrap();
        let history = format!("{base}/runs/{run}");
        let initial = api.raw(&snapshot, None, 200).await;
        let empty = api.raw(&history, None, 200).await;
        for (path, fragment) in [
            ("commands", r#""command":{"ac.off":null}"#),
            ("commands", r#""command":"ac.on","command":"ac.off""#),
            ("commands", r#""comm\u0061nd":"ac.off","command":"ac.off""#),
            ("commands", r#""requestId":"other","command":"ac.off""#),
            ("commands", r#""expectedRunId":"other","command":"ac.off""#),
            ("events", r#""type":{"window.open":null}"#),
            ("events", r#""type":"window.close","type":"window.open""#),
        ] {
            let raw = format!(r#"{{{fragment},"expectedRunId":"{run}","requestId":"K"}}"#);
            api.raw(&format!("{base}/{path}"), Some(raw), 400).await;
            assert_eq!(api.raw(&snapshot, None, 200).await, initial);
            assert_eq!(api.raw(&history, None, 200).await, empty);
        }
        let command = format!("{base}/commands");
        let valid = command_body(run, "K", "ac.off").to_string();
        let ok = api.raw(&command, Some(valid.clone()), 200).await;
        let malformed = valid.replace(r#""ac.off""#, r#"{"ac.off":null}"#);
        api.raw(&command, Some(malformed), 400).await;
        assert_eq!(api.raw(&command, Some(valid), 200).await, ok);
        assert_eq!(
            api.raw(&history, None, 200).await["entries"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
    }
}
