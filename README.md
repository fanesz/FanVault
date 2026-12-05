# FanVault

Aplikasi penyimpanan foto & file pribadi/keluarga berkecepatan tinggi di **home server** dengan prioritas transfer **jaringan lokal (LAN Wi-Fi)** dan fallback otomatis ke **Internet** saat di luar rumah.

## Struktur Monorepo

- `server/` — Backend **Rust** (`Axum 0.8` + `SQLite WAL` + SIMD image optimization `fast_image_resize` + `WebP` + `ThumbHash` + `mDNS` + chunked upload + streaming ZIP).
- `app/` — Client **Tauri v2 + React 19 + Vite 7 + Tailwind CSS 4** untuk Web/PWA, Desktop, dan Mobile.
- `deploy/` — Konfigurasi **Docker Compose** dan [Makefile](deploy/Makefile) untuk deploy server (serta hosting Web/PWA dari `app/dist`).

## Menjalankan Home Server (`server/`)

Tersedia [Makefile](server/Makefile) di `server/` untuk mempermudah menjalankan dan mengelola server (mendukung Windows maupun Linux/macOS):

```bash
cd server
make env             # Salin .env.example ke .env (otomatis jalan saat dev/run)
# Edit JWT_SECRET dan ADMIN_PASSWORD di .env
make dev             # Jalankan server mode development (cargo run)
make run             # Jalankan server mode release (cargo run --release)
```

Perintah development lainnya (jalankan di `server/` atau dengan `make -C server <target>` dari root):

- `make help` — Tampilkan semua target yang tersedia
- `make build` / `make build-release` — Build binary debug / release
- `make test` — Jalankan `cargo test`
- `make check` / `make lint` / `make fmt` / `make fmt-check` — Cek kompilasi, `clippy`, dan format kode
- `make clean` — Hapus artefak build (`cargo clean`)

## Deploy dengan Docker Compose (`deploy/`)

Konfigurasi Docker Compose berada di [deploy/docker-compose.yml](deploy/docker-compose.yml) dan dikelola lewat [deploy/Makefile](deploy/Makefile):

```bash
cd deploy
make env             # Salin ../server/.env.example ke ../server/.env jika belum ada
make up              # Build & jalankan server (detached)
make up-web          # Build frontend Web/PWA (../app/dist) lalu jalankan server
make logs            # Lihat log container
make down            # Hentikan & hapus container
```

## Menjalankan Client (`app/`)

```bash
cd app
bun install
bun run dev          # Web / browser (http://localhost:1420)
bun run tauri dev    # Desktop app
```

## Mobile (Android & iOS) & Share dari Galeri

FanVault mendukung penerimaan kiriman langsung dari menu **Bagikan (Share)** galeri HP ke layar konfirmasi upload sederhana (`/share`):

- **PWA (Android Chrome "Install App")**: Sudah aktif lewat `manifest.webmanifest` (`share_target`) dan `sw.js`.
- **Native Android & iOS (Tauri v2 + `tauri-plugin-sharehub`)**: Terintegrasi di `app/src-tauri/`. Lihat panduan singkat setup `AndroidManifest.xml` dan target Xcode **Share Extension** di [app/src-tauri/ios-share-extension/README.md](app/src-tauri/ios-share-extension/README.md).
