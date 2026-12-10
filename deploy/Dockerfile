# Stage 1: Build Frontend Web/PWA
FROM oven/bun:1-alpine AS web-builder
WORKDIR /web
COPY app/package.json app/bun.lock* ./
RUN bun install --frozen-lockfile
COPY app/ ./
RUN bun run build

# Stage 2: Build Backend Rust
FROM rust:1-bookworm AS server-builder
WORKDIR /app
COPY server/Cargo.toml server/Cargo.lock* ./
COPY server/migrations ./migrations
COPY server/src ./src
RUN cargo build --release

# Stage 3: Runtime ringan dengan ffmpeg & web static
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    libwebp7 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=server-builder /app/target/release/fanvault-server /usr/local/bin/fanvault-server
COPY --from=web-builder /web/dist /data/web

ENV HOST=0.0.0.0
ENV PORT=7103
ENV STORAGE_DIR=/data/storage
ENV DATABASE_URL=sqlite:///data/storage/fanvault.db
ENV STATIC_WEB_DIR=/data/web

EXPOSE 7103
VOLUME ["/data/storage"]

CMD ["fanvault-server"]
