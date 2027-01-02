mod core_adapter;
pub mod decision;
mod home;
mod strict_json;

// Offline experiment input only. No HTTP route accepts a controlled batch.
pub use home::controlled;
#[cfg(any(test, feature = "p2-live-test"))]
pub use home::live;

use std::sync::{Arc, Mutex, MutexGuard};

use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use serde::{
    Deserialize, Deserializer,
    de::{self, DeserializeOwned, MapAccess, Visitor},
};
use serde_json::{Map, Value};

use decision::{Decision, DecisionRequest, HomeCommand};
use home::{
    CommandEntry, Execution, HomeState, RequestIds, ResetError, ResetRequest, RunHistory,
    Simulator, Snapshot, WindowEvent, WriteError,
};

#[derive(Clone)]
struct AppState {
    simulator: Arc<Mutex<Simulator>>,
    clock: Arc<dyn Fn() -> u64 + Send + Sync>,
    decide: Arc<Decide>,
}

impl AppState {
    fn lock(&self) -> Result<MutexGuard<'_, Simulator>, ApiError> {
        self.simulator.lock().map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorBody::Message {
                    message: "Home simulator unavailable.",
                }),
            )
        })
    }
}

#[derive(serde::Serialize)]
#[serde(untagged)]
enum ErrorBody {
    Message { message: &'static str },
    Conflict { code: &'static str },
}

type ApiError = (StatusCode, Json<ErrorBody>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EventRequest {
    #[serde(rename = "type", deserialize_with = "operation")]
    event: WindowEvent,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CommandRequest {
    #[serde(deserialize_with = "operation")]
    command: HomeCommand,
}

type Decide = dyn Fn(DecisionRequest) -> Decision + Send + Sync;

// Unit enums also accept {"variant":null} by default. On the wire an operation
// is always a string. Keep the variant names in a single place.
fn operation<'de, D: Deserializer<'de>, T: DeserializeOwned>(d: D) -> Result<T, D::Error> {
    let name = String::deserialize(d)?;
    T::deserialize(de::value::StringDeserializer::<D::Error>::new(name))
}

// v1 separates optional tracking fields from the payload. Check the original
// keys before building a map, otherwise a later key silently replaces the first.
struct UniqueObject(Map<String, Value>);

impl<'de> Deserialize<'de> for UniqueObject {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct ObjectVisitor;
        impl<'de> Visitor<'de> for ObjectVisitor {
            type Value = UniqueObject;

            fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("an object with unique keys")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut fields = Map::new();
                while let Some(key) = map.next_key::<String>()? {
                    if fields.contains_key(&key) {
                        return Err(de::Error::custom("duplicate field"));
                    }
                    fields.insert(key, map.next_value()?);
                }
                Ok(UniqueObject(fields))
            }
        }
        d.deserialize_map(ObjectVisitor)
    }
}

type JsonObject = Result<Json<UniqueObject>, JsonRejection>;

fn invalid_json() -> ApiError {
    (
        StatusCode::BAD_REQUEST,
        Json(ErrorBody::Message {
            message: "Invalid JSON request.",
        }),
    )
}

fn parse_object<T: DeserializeOwned>(object: Map<String, Value>) -> Result<T, ApiError> {
    serde_json::from_value(Value::Object(object)).map_err(|_| invalid_json())
}

fn write_error(error: WriteError) -> ApiError {
    let (status, message) = match error {
        WriteError::ResetDivergence => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorBody::Conflict {
                    code: "RESET_DIVERGENCE",
                }),
            );
        }
        WriteError::TimeRegression => {
            return (
                StatusCode::CONFLICT,
                Json(ErrorBody::Conflict {
                    code: "TIME_REGRESSION",
                }),
            );
        }
        WriteError::MissingIds => (
            StatusCode::BAD_REQUEST,
            "Provide expectedRunId and requestId together.",
        ),
        WriteError::StaleRun => (StatusCode::CONFLICT, "This experiment is no longer active."),
        WriteError::StaleTrackedRun => {
            return (
                StatusCode::CONFLICT,
                Json(ErrorBody::Conflict { code: "STALE_RUN" }),
            );
        }
        WriteError::ReusedId => (
            StatusCode::CONFLICT,
            "Request ID already used for a different operation.",
        ),
        WriteError::Halted => (
            StatusCode::CONFLICT,
            "Experiment halted. Reset to continue.",
        ),
    };
    (status, Json(ErrorBody::Message { message }))
}

fn require_write<T: DeserializeOwned>(
    body: JsonObject,
) -> Result<(T, Option<RequestIds>), ApiError> {
    let Json(UniqueObject(mut data)) = body.map_err(|_| invalid_json())?;
    let ids = match (data.remove("expectedRunId"), data.remove("requestId")) {
        (None, None) => None,
        (Some(Value::String(expected_run_id)), Some(Value::String(request_id)))
            if !expected_run_id.trim().is_empty() && !request_id.trim().is_empty() =>
        {
            Some(RequestIds {
                expected_run_id,
                request_id,
            })
        }
        _ => return Err(write_error(WriteError::MissingIds)),
    };
    Ok((parse_object(data)?, ids))
}

pub fn router(clock: impl Fn() -> u64 + Send + Sync + 'static) -> Router {
    build_router(clock, None)
}

pub fn router_with_core(
    clock: impl Fn() -> u64 + Send + Sync + 'static,
    decide: impl Fn(DecisionRequest) -> Decision + Send + Sync + 'static,
) -> Router {
    build_router(clock, Some(Arc::new(decide)))
}

fn build_router(
    clock: impl Fn() -> u64 + Send + Sync + 'static,
    custom: Option<Arc<Decide>>,
) -> Router {
    // Only the bundled evaluator can attest to the fixed pilot definition.
    let (decide, pilot_hash): (Arc<Decide>, _) = match custom {
        Some(decide) => (decide, None),
        None => (
            Arc::new(core_adapter::evaluate),
            automata_core::evidence::pilot_semantic_hash()
                .inspect_err(|issue| eprintln!("Pilot evidence unavailable: {issue:?}"))
                .ok(),
        ),
    };
    let simulator = Simulator::new(clock(), pilot_hash);
    Router::new()
        .route("/api/v1/home/state", get(read_state))
        .route("/api/v1/home/snapshot", get(read_snapshot))
        .route("/api/v1/home/events", post(apply_event))
        .route("/api/v1/home/reset", post(reset))
        .route("/api/v1/home/commands", post(submit_command))
        .route("/api/v1/home/runs/{run_id}", get(read_history))
        .with_state(AppState {
            simulator: Arc::new(Mutex::new(simulator)),
            clock: Arc::new(clock),
            decide,
        })
}

async fn read_state(State(app): State<AppState>) -> Result<Json<HomeState>, ApiError> {
    Ok(Json(app.lock()?.state()))
}

async fn read_snapshot(State(app): State<AppState>) -> Result<Json<Snapshot>, ApiError> {
    Ok(Json(app.lock()?.snapshot()))
}

async fn apply_event(
    State(app): State<AppState>,
    body: JsonObject,
) -> Result<Json<HomeState>, ApiError> {
    let (request, ids) = require_write::<EventRequest>(body)?;
    let received = (app.clock)();
    let mut simulator = app.lock()?;
    simulator
        .apply_event(request.event, (received, (app.clock)()), ids)
        .map(Json)
        .map_err(write_error)
}

async fn reset(
    State(app): State<AppState>,
    body: JsonObject,
) -> Result<impl axum::response::IntoResponse, ApiError> {
    let Json(UniqueObject(data)) = body.map_err(|_| invalid_json())?;
    let request: ResetRequest = parse_object(data)?;
    let mut simulator = app.lock()?;
    simulator
        .reset(request, app.clock.as_ref())
        .map(Json)
        .map_err(|error| {
            let code = match error {
                ResetError::Malformed => return invalid_json(),
                ResetError::StaleRun => "STALE_RUN",
                ResetError::TokenConflict => "RESET_TOKEN_CONFLICT",
                ResetError::TokenRequired => "RESET_TOKEN_REQUIRED",
                ResetError::NotAuthorized => "RUN_NOT_AUTHORIZED",
            };
            (StatusCode::CONFLICT, Json(ErrorBody::Conflict { code }))
        })
}

async fn submit_command(
    State(app): State<AppState>,
    body: JsonObject,
) -> Result<(StatusCode, Json<CommandEntry>), ApiError> {
    let (request, ids) = require_write::<CommandRequest>(body)?;
    let received = (app.clock)();
    let mut simulator = app.lock()?;
    let entry = simulator
        .submit_command(
            request.command,
            (received, (app.clock)()),
            ids,
            app.decide.as_ref(),
        )
        .map_err(write_error)?;
    let status = if matches!(entry.decision, Decision::Invalid { .. })
        || entry.execution == Execution::PredictionMismatch
        || (entry.execution == Execution::Skipped
            && matches!(entry.decision, Decision::Allow { .. }))
    {
        StatusCode::INTERNAL_SERVER_ERROR
    } else {
        StatusCode::OK
    };
    Ok((status, Json(entry)))
}

async fn read_history(
    State(app): State<AppState>,
    Path(run_id): Path<String>,
) -> Result<Json<RunHistory>, ApiError> {
    let history = app.lock()?.history(&run_id).ok_or((
        StatusCode::NOT_FOUND,
        Json(ErrorBody::Message {
            message: "Experiment run not found.",
        }),
    ))?;
    // Hash the immutable snapshot after releasing the simulator lock.
    Ok(Json(history.with_trace()))
}
