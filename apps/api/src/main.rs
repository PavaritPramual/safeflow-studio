use std::{env, time::Instant};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".into());
    let listener = tokio::net::TcpListener::bind((host.as_str(), 3000)).await?;
    println!("SafeFlow Studio listening at {}", listener.local_addr()?);

    let start = Instant::now();
    axum::serve(
        listener,
        safeflow_api::router(move || start.elapsed().as_millis() as u64),
    )
    .await?;
    Ok(())
}
