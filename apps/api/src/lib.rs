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

use home::{HomeState, Reset, RunHistory, Simulator, WindowEvent};

#[derive(Clone)]
struct AppState {
    simulator: Arc<Mutex<Simulator>>,
    clock: Arc<dyn Fn() -> u64 + Send + Sync>,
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
struct ResetRequest {}

type JsonObject = Result<Json<Map<String, Value>>, JsonRejection>;

fn require_json<T: DeserializeOwned>(body: JsonObject) -> Result<T, ApiError> {
    let invalid = || {
        (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                message: "Invalid JSON request.",
            }),
        )
    };
    let Json(object) = body.map_err(|_| invalid())?;
    serde_json::from_value(Value::Object(object)).map_err(|_| invalid())
}

pub fn router(clock: impl Fn() -> u64 + Send + Sync + 'static) -> Router {
    let simulator = Simulator::new(clock());
    Router::new()
        .route("/api/v1/home/state", get(read_state))
        .route("/api/v1/home/events", post(apply_event))
        .route("/api/v1/home/reset", post(reset))
        .route("/api/v1/home/runs/{run_id}", get(read_history))
        .with_state(AppState {
            simulator: Arc::new(Mutex::new(simulator)),
            clock: Arc::new(clock),
        })
}

async fn read_state(State(app): State<AppState>) -> Result<Json<HomeState>, ApiError> {
    Ok(Json(app.lock()?.state()))
}

async fn apply_event(
    State(app): State<AppState>,
    body: JsonObject,
) -> Result<Json<HomeState>, ApiError> {
    let request: EventRequest = require_json(body)?;
    Ok(Json(app.lock()?.apply_event(request.event, (app.clock)())))
}

async fn reset(State(app): State<AppState>, body: JsonObject) -> Result<Json<Reset>, ApiError> {
    require_json::<ResetRequest>(body)?;
    Ok(Json(app.lock()?.reset((app.clock)())))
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
