pub mod decision;
mod home;

use std::sync::{Arc, Mutex, MutexGuard};

use axum::{
    Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::StatusCode,
    routing::{get, post},
};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Map, Value};

use decision::{Decision, DecisionRequest, HomeCommand};
use home::{
    CommandEntry, Execution, HomeState, RequestIds, Reset, RunHistory, Simulator, WindowEvent,
    WriteError,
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
                Json(ErrorBody {
                    message: "Home simulator unavailable.",
                }),
            )
        })
    }
}

#[derive(serde::Serialize)]
struct ErrorBody {
    message: &'static str,
}

type ApiError = (StatusCode, Json<ErrorBody>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EventRequest {
    #[serde(rename = "type")]
    event: WindowEvent,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ResetRequest {
    #[serde(default, rename = "requireRequestIds")]
    require_request_ids: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CommandRequest {
    command: HomeCommand,
}

type Decide = dyn Fn(DecisionRequest) -> Decision + Send + Sync;

type JsonObject = Result<Json<Map<String, Value>>, JsonRejection>;

fn invalid_json() -> ApiError {
    (
        StatusCode::BAD_REQUEST,
        Json(ErrorBody {
            message: "Invalid JSON request.",
        }),
    )
}

fn parse_object<T: DeserializeOwned>(object: Map<String, Value>) -> Result<T, ApiError> {
    serde_json::from_value(Value::Object(object)).map_err(|_| invalid_json())
}

fn write_error(error: WriteError) -> ApiError {
    let (status, message) = match error {
        WriteError::MissingIds => (
            StatusCode::BAD_REQUEST,
            "Provide expectedRunId and requestId together.",
        ),
        WriteError::StaleRun => (StatusCode::CONFLICT, "This experiment is no longer active."),
        WriteError::ReusedId => (
            StatusCode::CONFLICT,
            "Request ID already used for a different operation.",
        ),
        WriteError::Halted => (
            StatusCode::CONFLICT,
            "Experiment halted after a prediction mismatch. Reset to continue.",
        ),
    };
    (status, Json(ErrorBody { message }))
}

fn require_write<T: DeserializeOwned>(
    body: JsonObject,
) -> Result<(T, Option<RequestIds>), ApiError> {
    let Json(mut data) = body.map_err(|_| invalid_json())?;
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
    router_with_core(clock, |_| Decision::Invalid {
        reason: "Automata Core is not configured.".into(),
    })
}

pub fn router_with_core(
    clock: impl Fn() -> u64 + Send + Sync + 'static,
    decide: impl Fn(DecisionRequest) -> Decision + Send + Sync + 'static,
) -> Router {
    let simulator = Simulator::new(clock());
    Router::new()
        .route("/api/v1/home/state", get(read_state))
        .route("/api/v1/home/events", post(apply_event))
        .route("/api/v1/home/reset", post(reset))
        .route("/api/v1/home/commands", post(submit_command))
        .route("/api/v1/home/runs/{run_id}", get(read_history))
        .with_state(AppState {
            simulator: Arc::new(Mutex::new(simulator)),
            clock: Arc::new(clock),
            decide: Arc::new(decide),
        })
}

async fn read_state(State(app): State<AppState>) -> Result<Json<HomeState>, ApiError> {
    Ok(Json(app.lock()?.state()))
}

async fn apply_event(
    State(app): State<AppState>,
    body: JsonObject,
) -> Result<Json<HomeState>, ApiError> {
    let (request, ids) = require_write::<EventRequest>(body)?;
    let mut simulator = app.lock()?;
    simulator
        .apply_event(request.event, (app.clock)(), ids)
        .map(Json)
        .map_err(write_error)
}

async fn reset(State(app): State<AppState>, body: JsonObject) -> Result<Json<Reset>, ApiError> {
    let Json(data) = body.map_err(|_| invalid_json())?;
    let request: ResetRequest = parse_object(data)?;
    Ok(Json(
        app.lock()?
            .reset((app.clock)(), request.require_request_ids),
    ))
}

async fn submit_command(
    State(app): State<AppState>,
    body: JsonObject,
) -> Result<(StatusCode, Json<CommandEntry>), ApiError> {
    let (request, ids) = require_write::<CommandRequest>(body)?;
    let entry = app
        .lock()?
        .submit_command(request.command, (app.clock)(), ids, app.decide.as_ref())
        .map_err(write_error)?;
    let status = if matches!(entry.decision, Decision::Invalid { .. })
        || entry.execution == Execution::PredictionMismatch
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
    app.lock()?.history(&run_id).map(Json).ok_or((
        StatusCode::NOT_FOUND,
        Json(ErrorBody {
            message: "Experiment run not found.",
        }),
    ))
}
