.PHONY: help env dev run build build-release test check lint fmt fmt-check clean

.DEFAULT_GOAL := help

ifeq ($(OS),Windows_NT)
	SHELL := cmd.exe
	EMPTY_LINE = @echo.
else
	EMPTY_LINE = @echo ""
endif

help: ## Tampilkan daftar command yang tersedia
	@echo FanVault Server - Makefile Commands:
	$(EMPTY_LINE)
	@echo   make env            Salin .env.example ke .env jika belum ada
	@echo   make dev            Jalankan server mode development - cargo run
	@echo   make run            Jalankan server mode release - cargo run --release
	@echo   make build          Build binary debug
	@echo   make build-release  Build binary release
	@echo   make test           Jalankan semua unit dan integration tests
	@echo   make check          Cek kompilasi tanpa build binary
	@echo   make lint           Jalankan cargo clippy
	@echo   make fmt            Format kode dengan cargo fmt
	@echo   make fmt-check      Cek format kode tanpa mengubah file
	@echo   make clean          Hapus artefak build target/

env: ## Salin .env.example ke .env jika belum ada
ifeq ($(OS),Windows_NT)
	@if not exist .env (copy .env.example .env >nul && echo Created .env from .env.example) else (echo .env already exists.)
else
	@if [ ! -f .env ]; then cp .env.example .env && echo "Created .env from .env.example"; else echo ".env already exists."; fi
endif

dev: env ## Jalankan server - debug mode
	cargo run

run: env ## Jalankan server - release mode
	cargo run --release

build: ## Build binary debug
	cargo build

build-release: ## Build binary release
	cargo build --release

test: ## Jalankan tests
	cargo test

check: ## Cek kompilasi
	cargo check

lint: ## Jalankan clippy
	cargo clippy --all-targets -- -D warnings

fmt: ## Format kode Rust
	cargo fmt

fmt-check: ## Cek format kode Rust
	cargo fmt -- --check

clean: ## Bersihkan target/
	cargo clean
