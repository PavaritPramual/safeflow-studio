//! P2 Live timing experiment. No Active admission, no new v1 commands.
//! The timed fixture and the temporary routes are excluded from ordinary builds.
use super::{
    HomeState, WindowEvent,
    controlled::{Command, MAX_MS, Request},
    reset::{ResetRecord, ResetRequest, ResetResponse},
};
use automata_core::{self as core, Outcome};
use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use serde::{Serialize, Serializer};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc, time::Instant};
use tokio::sync::Mutex;
use uuid::Uuid;

#[cfg(test)]
mod controlled_tests;

#[cfg(test)]
mod tests;

const TIME_HASH: &str = "42eaba1bdeecf6770d97c4ab3b4c3976b63e68177be9643b1775b49ecb0f7e8c";
const NS_PER_MS: u128 = 1_000_000;
type Failure = (StatusCode, Json<Value>);
type Reply = (StatusCode, Json<Value>);

fn conflict(code: &'static str) -> Failure {
    (StatusCode::CONFLICT, Json(json!({"code": code})))
}

fn bad_request() -> Failure {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({"code":"INVALID_REQUEST"})),
    )
}

// The server clock is shared by all steps. Only tests can inject a clock.
// Time is translated to the current run's origin before any unit conversion.
enum Clock {
    Monotonic(Instant),
    #[cfg(test)]
    Controlled(u64),
    #[cfg(test)]
    Test {
        read: Box<dyn Fn() -> u128 + Send + Sync>,
        gate: Option<Arc<tests::ReceiptGate>>,
    },
}

impl Clock {
    fn now(&self) -> u128 {
        match self {
            Self::Monotonic(origin) => origin.elapsed().as_nanos(),
            #[cfg(test)]
            Self::Test { read, .. } => read(),
            #[cfg(test)]
            Self::Controlled(ms) => u128::from(*ms) * NS_PER_MS,
        }
    }

    fn source(&self) -> &'static str {
        match self {
            Self::Monotonic(_) => "monotonic",
            #[cfg(test)]
            Self::Test { .. } => "test",
            #[cfg(test)]
            Self::Controlled(_) => "controlled",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default)]
struct Ns(u128);

impl Serialize for Ns {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(&self.0)
    }
}

impl Ns {
    fn since(self, start: Self) -> Result<Self, Failure> {
        self.0
            .checked_sub(start.0)
            .map(Self)
            .ok_or_else(|| conflict("TIME_REGRESSION"))
    }

    fn ms(self) -> Result<u64, Failure> {
        u64::try_from(self.0 / NS_PER_MS)
            .ok()
            .filter(|v| *v <= MAX_MS)
            .ok_or_else(|| conflict("TIME_OUT_OF_RANGE"))
    }
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct History {
    last_off_observed_at: Option<Ns>,
    model_reset_at: Option<Ns>,
}

struct Recorded {
    input: Request,
    reply: Reply,
}

struct Run {
    id: String,
    origin: u128,
    state: HomeState,
    clocks: History,
    last_processed: Ns,
    last_write: Option<Ns>,
    last_change: Option<Ns>,
    entries: Vec<Recorded>,
    index: HashMap<String, usize>,
    halted: bool,
    integer_trace_possible: bool,
}

fn bits(s: HomeState) -> String {
    format!(
        "{}{}{}",
        u8::from(s.window_open),
        u8::from(s.ac_on),
        u8::from(s.fan_on)
    )
}

impl Run {
    fn new(origin: u128) -> Self {
        Self {
            id: Uuid::new_v4().to_string(),
            origin,
            state: HomeState::INITIAL,
            clocks: History::default(),
            last_processed: Ns(0),
            last_write: None,
            last_change: None,
            entries: Vec::new(),
            index: HashMap::new(),
            halted: false,
            integer_trace_possible: true,
        }
    }

    fn snapshot(&self) -> Value {
        json!({
            "currentRunId":self.id, "state":bits(self.state), "sequence":self.entries.len(),
            "clock":self.clocks, "lastProcessedAt":self.last_processed,
            "lastStateWriteAt":self.last_write, "lastChangeAt":self.last_change,
            "runStatus":if self.halted {"halted"} else {"running"}
        })
    }

    fn relative(&self, raw: u128) -> Result<Ns, Failure> {
        let stamp = Ns(raw).since(Ns(self.origin))?;
        stamp.ms()?;
        Ok(stamp)
    }

    fn step(&mut self, app: &App, input: Request, received: u128) -> Result<Reply, Failure> {
        let (expected, id) = input.ids();
        if expected != self.id {
            return Err(conflict("STALE_RUN"));
        }
        if let Some(index) = self.index.get(id) {
            let original = &self.entries[*index];
            return if original.input == input {
                Ok(original.reply.clone())
            } else {
                Err(conflict("REQUEST_ID_CONFLICT"))
            };
        }
        if self.halted {
            return Err(conflict("RUN_HALTED"));
        }
        if self.clocks.last_off_observed_at != self.clocks.model_reset_at {
            self.halted = true;
            return Err(conflict("RESET_DIVERGENCE"));
        }

        // The caller holds the same lock from lookup through recording. A queued
        // request can predate the last completion, its evaluation cannot.
        let received_at = self.relative(received)?;
        let before = self.state;
        let evaluated = self.relative(app.clock.now())?;
        if evaluated < received_at || evaluated < self.last_processed {
            return Err(conflict("TIME_REGRESSION"));
        }
        let elapsed = self
            .clocks
            .model_reset_at
            .map(|t| evaluated.since(t))
            .transpose()?;
        let elapsed_ms = elapsed.map(Ns::ms).transpose()?;
        let reference = self
            .clocks
            .last_off_observed_at
            .map(|t| evaluated.since(t))
            .transpose()?;
        let mut entry = json!({
            "runId":self.id, "requestId":id, "sequence":self.entries.len()+1,
            "unit":"ns", "clockSource":app.clock.source(),
            "receivedAt":received_at, "evaluatedAt":evaluated,
            "clockBefore":self.clocks, "stateBefore":bits(before),
            "elapsedNs":elapsed, "elapsedMs":elapsed_ms, "referenceElapsedNs":reference,
            "attemptCount":0, "confirmedReset":[], "observedAt":null, "changedAt":null
        });

        // Stage simulator changes locally. A bad test-clock sample must not
        // publish half a step or reserve its ID.
        let mut next = before;
        let mut end = evaluated;
        let mut write = None;
        let mut clocks = self.clocks;
        let mut halted = false;
        match &input {
            Request::Event { event, .. } => {
                next.window_open = *event == WindowEvent::Open;
                write = Some(evaluated);
                entry["source"] = json!("external-event");
                entry["event"] = json!(event);
                entry["outcome"] = json!("external");
            }
            Request::Command { command, .. } => {
                let name = match command {
                    Command::AcOn => "ac.on",
                    Command::AcOff => "ac.off",
                    Command::FanOn => "fan.on",
                };
                let decision = core::decide_with(
                    &app.model,
                    &app.policy,
                    &core::DecisionRequest {
                        model: app.model.reference.clone(),
                        rules: app.policy.required_rules.clone(),
                        state: core::home::state(before.window_open, before.ac_on, before.fan_on),
                        time_ms: evaluated.ms()?,
                        clocks: elapsed_ms
                            .map(|ms| ("acRestMs".to_owned(), ms))
                            .into_iter()
                            .collect(),
                        command: name.into(),
                    },
                );
                entry["source"] = json!(match &app.clock {
                    #[cfg(test)]
                    Clock::Controlled(_) => "controlled-command",
                    _ => "live-command",
                });
                entry["command"] = json!(name);
                entry["outcome"] = json!(decision.outcome());
                entry["reasonCode"] = json!(decision.reason_code.as_str());
                entry["evaluatedTransitionId"] = json!(decision.transition_id);
                entry["proposedReset"] = json!(decision.reset);
                entry["execution"] = json!("skipped");
                entry["readStatus"] = json!("notRead");
                entry["observedState"] = Value::Null;
                halted = decision.outcome() == Outcome::Invalid;
                if decision.outcome() == Outcome::Allow {
                    let turns_off = before.ac_on && *command == Command::AcOff;
                    if (turns_off && decision.reset.as_slice() != ["acRestMs"])
                        || (!turns_off && !decision.reset.is_empty())
                    {
                        self.halted = true;
                        return Err(conflict("RESET_DIVERGENCE"));
                    }
                    // The simulator acts on the command, never on predicted bits.
                    let applied = self.relative(app.clock.now())?;
                    match command {
                        Command::AcOff => next.ac_on = false,
                        Command::AcOn => next.ac_on = true,
                        Command::FanOn => next.fan_on = true,
                    }
                    let observed = self.relative(app.clock.now())?;
                    if applied < evaluated || observed < applied {
                        return Err(conflict("TIME_REGRESSION"));
                    }
                    write = Some(applied);
                    end = observed;
                    entry["attemptCount"] = json!(1);
                    entry["observedAt"] = json!(observed);
                    entry["observedState"] = json!(bits(next));
                    entry["readStatus"] = json!("observed");
                    if before.ac_on && !next.ac_on {
                        clocks.last_off_observed_at = Some(applied);
                    }
                    let actual = core::home::state(next.window_open, next.ac_on, next.fan_on);
                    if decision.next_state.as_ref() == Some(&actual) {
                        entry["execution"] = json!("applied");
                        if decision.reset.as_slice() == ["acRestMs"] {
                            clocks.model_reset_at = Some(applied);
                            entry["confirmedReset"] = json!(decision.reset);
                        }
                    } else {
                        entry["execution"] = json!("mismatch");
                        halted = true;
                    }
                }
            }
        }
        if next != before {
            self.last_change = write;
            entry["changedAt"] = json!(write);
        }
        self.state = next;
        self.clocks = clocks;
        self.last_processed = end;
        // Lossy ms projection cannot be used to claim equivalence. A delayed
        // device change is outside the instantaneous reference model too.
        self.integer_trace_possible &=
            evaluated.0.is_multiple_of(NS_PER_MS) && write.is_none_or(|at| at == evaluated);
        self.last_write = write.or(self.last_write);
        self.halted = halted;
        entry["clockAfter"] = json!(clocks);
        entry["stateAfter"] = json!(bits(next));
        entry["lastProcessedAt"] = json!(end);
        entry["lastStateWriteAt"] = json!(self.last_write);
        entry["lastChangeAt"] = json!(self.last_change);
        let status = if halted {
            StatusCode::INTERNAL_SERVER_ERROR
        } else {
            StatusCode::OK
        };
        let reply = (status, Json(entry));
        self.index.insert(id.to_owned(), self.entries.len());
        self.entries.push(Recorded {
            input,
            reply: reply.clone(),
        });
        Ok(reply)
    }
}

struct Store {
    current: Run,
    previous: HashMap<String, Run>,
    resets: HashMap<String, ResetRecord>,
}

struct App {
    clock: Clock,
    model: core::Model,
    policy: core::PolicyProfile,
    store: Mutex<Store>,
}

impl App {
    fn metadata(&self) -> Value {
        json!({"mode":"live","clockSource":self.clock.source(),"unit":"ns",
            "modelRevision":self.model.reference.version,"semanticHash":TIME_HASH,
            "profile":"home-timed-fixture","eligibleForActivation":false})
    }
}

/// The binary only mounts this experiment when built with p2-live-test.
pub fn router() -> Result<Router, &'static str> {
    build(Clock::Monotonic(Instant::now()))
}

fn new_app(clock: Clock) -> Result<App, &'static str> {
    let fixture = core::home::inspect_fixture(include_bytes!(
        "../../../../docs/experiments/0.3.0/core/models/TIME.json"
    ))
    .map_err(|_| "invalid P2 clock fixture")?;
    if fixture.semantic_hash != TIME_HASH {
        return Err("P2 fixture identity changed");
    }
    let policy = core::PolicyProfile {
        model: core::Reference::new("smart-home", 2),
        required_rules: core::home::policy().required_rules,
    };
    fixture
        .model
        .validate(&policy)
        .map_err(|_| "invalid P2 policy binding")?;
    let store = Mutex::new(Store {
        current: Run::new(clock.now()),
        previous: HashMap::new(),
        resets: HashMap::new(),
    });
    Ok(App {
        clock,
        model: fixture.model,
        policy,
        store,
    })
}

fn build(clock: Clock) -> Result<Router, &'static str> {
    let app = Arc::new(new_app(clock)?);
    let routes = Router::new()
        .route("/snapshot", get(snapshot))
        .route("/runs/{id}", get(history))
        .route("/reset", post(reset))
        .route("/events", post(event))
        .route("/commands", post(command))
        .with_state(app);
    Ok(Router::new().nest("/api/experimental/live", routes))
}

async fn snapshot(State(app): State<Arc<App>>) -> Result<Json<Value>, Failure> {
    let mut result = app.store.lock().await.current.snapshot();
    result["experiment"] = app.metadata();
    Ok(Json(result))
}

async fn history(
    State(app): State<Arc<App>>,
    Path(id): Path<String>,
) -> Result<Json<Value>, Failure> {
    let store = app.store.lock().await;
    let run = if store.current.id == id {
        &store.current
    } else {
        store
            .previous
            .get(&id)
            .ok_or_else(|| (StatusCode::NOT_FOUND, Json(json!({"code":"RUN_NOT_FOUND"}))))?
    };
    let mut result = app.metadata();
    result["runId"] = json!(run.id);
    result["integerTraceComparison"] = json!(if run.integer_trace_possible {
        "Not Run"
    } else {
        "Incomparable"
    });
    result["entries"] = Value::Array(run.entries.iter().map(|e| e.reply.1.0.clone()).collect());
    Ok(Json(result))
}

async fn reset(
    State(app): State<Arc<App>>,
    body: Result<Json<ResetRequest>, JsonRejection>,
) -> Result<Json<ResetResponse>, Failure> {
    let Ok(Json(ResetRequest::Tracked {
        expected_run_id,
        reset_token,
        require_request_ids,
    })) = body
    else {
        return Err(bad_request());
    };
    let mut store = app.store.lock().await;
    match ResetRecord::check(
        &store.resets,
        &store.current.id,
        &expected_run_id,
        &reset_token,
        require_request_ids,
    ) {
        Ok(Some(replay)) => return Ok(Json(replay)),
        Ok(None) => (),
        Err(super::ResetError::TokenConflict) => return Err(conflict("RESET_TOKEN_CONFLICT")),
        Err(super::ResetError::StaleRun) => return Err(conflict("STALE_RUN")),
        Err(_) => return Err(bad_request()),
    }
    // The validated fixture and policy are immutable for this server.
    let next = Run::new(app.clock.now());
    let id = next.id.clone();
    let prior = std::mem::replace(&mut store.current, next);
    store.previous.insert(prior.id.clone(), prior);
    store
        .resets
        .insert(reset_token, ResetRecord::new(expected_run_id, id.clone()));
    Ok(Json(ResetResponse::Tracked {
        is_current: true,
        current_run_id: id.clone(),
        created_run_id: id,
        replayed: false,
        state: HomeState::INITIAL,
    }))
}

type Input = Result<Json<Request>, JsonRejection>;

async fn submit(app: &App, body: Input, is_event: bool) -> Result<Reply, Failure> {
    let Json(input) = body.map_err(|_| bad_request())?;
    let (run, id) = input.ids();
    if run.trim().is_empty()
        || id.trim().is_empty()
        || matches!(input, Request::Event { .. }) != is_event
    {
        return Err(bad_request());
    }
    let received = app.clock.now();
    #[cfg(test)]
    if let Clock::Test {
        gate: Some(gate), ..
    } = &app.clock
    {
        gate.after_receipt(received, app).await;
    }
    let mut store = app.store.lock().await;
    if store.resets.is_empty() {
        return Err(conflict("RESET_TOKEN_REQUIRED"));
    }
    let result = store.current.step(app, input, received);
    #[cfg(test)]
    if let Clock::Test {
        gate: Some(gate), ..
    } = &app.clock
    {
        gate.before_unlock(received).await;
    }
    result
}

async fn event(State(app): State<Arc<App>>, body: Input) -> Result<Reply, Failure> {
    submit(&app, body, true).await
}

async fn command(State(app): State<Arc<App>>, body: Input) -> Result<Reply, Failure> {
    submit(&app, body, false).await
}
