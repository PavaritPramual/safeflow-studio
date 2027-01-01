use std::{env, time::Instant};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let listener = tokio::net::TcpListener::bind((host.as_str(), 3000)).await?;
    let start = Instant::now();
    let app = safeflow_api::router(move || start.elapsed().as_millis() as u64);
    #[cfg(feature = "p2-live-test")]
    let app = {
        if !listener.local_addr()?.ip().is_loopback() {
            return Err("P2 fixture experiments require loopback".into());
        }
        app.merge(safeflow_api::live::router()?)
    };
    println!("SafeFlow Studio listening at {}", listener.local_addr()?);
    axum::serve(listener, app).await?;
    Ok(())
}
