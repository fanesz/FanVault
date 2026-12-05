.PHONY: help env build-web up up-web down restart logs ps

.DEFAULT_GOAL := help

ifeq ($(OS),Windows_NT)
	SHELL := cmd.exe
	EMPTY_LINE = @echo.
else
	EMPTY_LINE = @echo ""
endif

help: ## Tampilkan daftar command deploy
	@echo FanVault Deploy - Docker Compose Commands:
	$(EMPTY_LINE)
	@echo   make env        Salin ../server/.env.example ke ../server/.env jika belum ada
	@echo   make build-web  Build frontend Web/PWA di ../app/dist
	@echo   make up         Build dan jalankan server via Docker Compose
	@echo   make up-web     Build frontend Web/PWA lalu jalankan Docker Compose
	@echo   make down       Hentikan dan hapus container Docker
	@echo   make restart    Restart container Docker
	@echo   make logs       Lihat log container Docker
	@echo   make ps         Lihat status container Docker

env: ## Salin ../server/.env.example ke ../server/.env jika belum ada
ifeq ($(OS),Windows_NT)
	@if not exist ..\server\.env (copy ..\server\.env.example ..\server\.env >nul && echo Created ../server/.env from .env.example) else (echo ../server/.env already exists.)
else
	@if [ ! -f ../server/.env ]; then cp ../server/.env.example ../server/.env && echo "Created ../server/.env from .env.example"; else echo "../server/.env already exists."; fi
endif

build-web: ## Build frontend Web/PWA ke ../app/dist
	cd ../app && bun install && bun run build

up: env ## Build dan jalankan via Docker Compose
	docker compose up -d --build

up-web: env build-web ## Build frontend lalu jalankan via Docker Compose
	docker compose up -d --build

down: ## Hentikan Docker Compose
	docker compose down

restart: ## Restart Docker Compose
	docker compose restart

logs: ## Lihat log Docker Compose
	docker compose logs -f

ps: ## Lihat status container
	docker compose ps
