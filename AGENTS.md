# FanVault Workspace Rules

These rules apply to all changes in the FanVault repository (`app/` and `server/`).

## 1. Frontend State Management & Caching (SWR / Zustand)

State consistency across tabs, mutations, and mobile WebViews is critical. Always follow these rules (see [app/docs/STATE_MANAGEMENT.md](./app/docs/STATE_MANAGEMENT.md) for examples):

1. **`useSWRMutation` `onSuccess` signature**: `onSuccess(data, key, config)` receives the **mutation key** as its 2nd argument — **never** the mutation `arg`. Service methods (including `DELETE`) MUST return the affected entity or deleted ID as `data` so `onSuccess(data)` uses the real value.
2. **Never parse or suffix-match raw SWR `cache.keys()`**: SWR v2 serializes array keys with its internal hash format (`@"a","b","",`), NOT `JSON.stringify`. Always serialize keys via `unstable_serialize(keyTuple)` when looking up or comparing entries in `cache`.
3. **Never write `undefined` with `{ revalidate: false }`**: Calling `mutate(key, undefined, { revalidate: false })` on an uncached key leaves `isLoading: true` forever (infinite skeleton). Always check `cache.get(serialized)?.data !== undefined` before syncing an unmounted tab; leave unvisited tabs untouched so they fetch normally on first open.
4. **Tab/Scope Switching (`keepPreviousData` & `dedupingInterval`)**:
   - Never use `keepPreviousData: true` unconditionally on multi-tab/scope hooks (`useVaultContents`, `useNotes`). Use `keepPreviousData: Boolean(search)` so switching tabs never shows stale data from the previous tab.
   - Keep `dedupingInterval` short (`1_500`–`2_000 ms`) on mutable lists so evicted keys are never blocked from refetching.
5. **Cross-Tab Mutation Sync**: Every create, update (including visibility changes `private ↔ public` and pin toggles), and delete MUST synchronously update all cached primary scope tabs (`all`, `public`, `private`) and revalidate/evict search caches.
6. **Auth Session & Storage Resilience**:
   - Maintain an in-memory fallback mirror for tokens/user alongside `try/catch` `localStorage` calls (`app/src/stores/shared/session.ts`) so iOS Safari `QuotaExceededError` never breaks auth.
   - Never call `clearSession()` on transient network errors during token refresh — only on HTTP `401`/`403` AND only if `getRefreshToken()` still equals the token that failed.
   - On login success, clear stale non-auth SWR entries so leftover `401` errors never appear.
   - Never trigger `failoverToRemote()` on `ERR_CANCELED` aborted requests.
7. **Media Cache & Rendering**:
   - Persist IndexedDB media records as `ArrayBuffer` + `mimeType` (never raw `Blob`) to avoid iOS Safari WebKit IDB corruption.
   - Never set `loading="lazy"` on `<img>` elements already backed by in-memory `blob:` URLs, and always include an `onError` fallback.
   - Never abort active Lightbox `preview`/`original` fetches on transient re-renders.

## 2. Backend & Build Rules

1. **Migrations**: Place SQL migrations in `server/migrations/000X_<name>.sql` using idempotent DDL (`CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`). `sqlx::migrate!("./migrations")` embeds and runs them once automatically on `make up`.
2. **Rust Cargo Commands**: Pass `--target-dir server/target/test-build` for backend `cargo test`/`cargo check` commands.
3. **Android Release APK**: Keep `isMinifyEnabled = false` in `app/src-tauri/gen/android/app/build.gradle.kts` (R8 strips Tauri plugins and causes startup crash) and use `--target aarch64` for compact (~20 MB) APKs unless universal ABI is explicitly requested.
4. **Verification**: Run `cd app; bun run build; bun run lint; bun test` (and `cargo test` when backend changes) before reporting completion.
