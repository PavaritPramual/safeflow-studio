use std::{
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, Response},
};
use hyper::client::conn::http1;
use hyper_util::rt::TokioIo;
use serde::Serialize;
use serde_json::Value;
use tokio::{net::TcpStream, time::timeout};
use tower::ServiceExt;

pub enum Target {
    Timed(Router, Arc<AtomicU64>),
    Localhost(u16),
}

#[derive(Serialize)]
pub struct Reply {
    pub status: u16,
    pub body: Value,
}

impl Target {
    pub fn set_ms(&self, ms: u64) {
        if let Self::Timed(_, clock) = self {
            clock.store(ms, Ordering::SeqCst);
        }
    }

    pub async fn call(&self, path: &str, payload: Option<&Value>) -> Reply {
        match timeout(Duration::from_secs(5), self.send(path, payload)).await {
            Ok(Ok(response)) => response,
            Ok(Err(error)) => Reply {
                status: 0,
                body: Value::String(error.to_string()),
            },
            Err(_) => Reply {
                status: 0,
                body: Value::String("timeout".into()),
            },
        }
    }

    async fn send(
        &self,
        path: &str,
        payload: Option<&Value>,
    ) -> Result<Reply, Box<dyn std::error::Error>> {
        let request = Request::builder()
            .method(if payload.is_some() { "POST" } else { "GET" })
            .uri(format!("/api/v1/home/{path}"))
            .header("Host", "localhost")
            .header("Content-Type", "application/json")
            .body(Body::from(
                payload.map(Value::to_string).unwrap_or_default(),
            ))?;
        let resp: Response<Body> = match self {
            Self::Timed(app, _) => app.clone().oneshot(request).await?,
            Self::Localhost(port) => {
                let socket = TcpStream::connect(("127.0.0.1", *port)).await?;
                let (mut sender, connection) = http1::handshake(TokioIo::new(socket)).await?;
                tokio::spawn(connection);
                sender.send_request(request).await?.map(Body::new)
            }
        };
        let status = resp.status().as_u16();
        let bytes = to_bytes(resp.into_body(), 256 * 1024).await?;
        let body = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        Ok(Reply { status, body })
    }
}
