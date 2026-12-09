FROM rust:1.96-bookworm AS build
WORKDIR /studio
COPY Cargo.toml Cargo.lock ./
COPY apps/api ./apps/api
RUN cargo build --release --locked --package safeflow-api

FROM debian:bookworm-slim
COPY --from=build /studio/target/release/safeflow-api /usr/local/bin/
USER 65534
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["safeflow-api"]
