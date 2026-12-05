# FanVault

Aplikasi penyimpanan foto & file pribadi/keluarga berkecepatan tinggi di **home server** dengan prioritas transfer **jaringan lokal (LAN Wi-Fi)** dan fallback otomatis ke **Internet** saat di luar rumah.

## Struktur Monorepo

- `server/` — Backend **Rust** (`Axum 0.8` + `SQLite WAL` + SIMD image optimization `fast_image_resize` + `WebP` + `ThumbHash` + `mDNS` + chunked upload + streaming ZIP).
- `app/` — Client **Tauri v2 + React 19 + Vite 7 + Tailwind CSS 4** untuk Web/PWA, Desktop, dan Mobile.

## Menjalankan Home Server (`server/`)

```bash
cd server
cp .env.example .env
# Edit JWT_SECRET dan ADMIN_PASSWORD di .env
cargo run --release
```

Atau dengan Docker Compose:

```bash
cd server
cp .env.example .env
docker compose up -d --build
```

## Menjalankan Client (`app/`)

```bash
cd app
bun install
bun run dev          # Web / browser (http://localhost:1420)
bun run tauri dev    # Desktop app
```
