# Stage 1: Build binary Rust
FROM rust:1-bookworm AS builder
WORKDIR /app
COPY Cargo.toml Cargo.lock* ./
COPY migrations ./migrations
COPY src ./src
RUN cargo build --release

# Stage 2: Runtime ringan dengan ffmpeg opsional untuk thumbnail video/HEIC
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    libwebp7 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /app/target/release/fanvault-server /usr/local/bin/fanvault-server

ENV HOST=0.0.0.0
ENV PORT=7103
ENV STORAGE_DIR=/data/storage
ENV DATABASE_URL=sqlite:///data/storage/fanvault.db

EXPOSE 7103
VOLUME ["/data/storage"]

CMD ["fanvault-server"]
