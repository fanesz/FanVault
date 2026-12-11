# FanVault State Management & Caching Guide

Dokumen ini mendokumentasikan aturan wajib untuk **SWR**, **Zustand**, **Auth Session**, dan **Media Cache** di `app/src/stores/`. Semua aturan ini dibuat berdasarkan bug nyata yang pernah terjadi di produksi (Desktop, Firefox, iOS Safari PWA, dan Android APK).

---

## 1. Aturan Wajib SWR & Mutasi

### 1.1 `useSWRMutation` — Parameter `onSuccess`
Di `swr/mutation`, signature callback adalah:
```ts
onSuccess?: (data: TData, key: string, config: ...) => void
```
Parameter ke-2 adalah **mutation key** (mis. `"notes/delete"`), **bukan** argumen `trigger(arg)`.

```ts
// SALAH — deletedId berisi string "notes/delete"!
onSuccess: (_res, deletedId) => ...

// BENAR — service mengembalikan id yang dihapus sebagai `data`
async deleteNote(id: string): Promise<string> {
  await this.api.DELETE(`/v1/notes/${id}`);
  return id;
}
// lalu di hook:
onSuccess: (deletedId) => ...
```

### 1.2 Jangan Pernah String-Match `cache.keys()` Secara Manual
SWR v2 men-serialize array key dengan format internal `@"notes","list","all","",` (berakhir koma, **bukan** JSON `["notes","list","all",""]`).

```ts
// SALAH — selalu cocok/tidak cocok dan bisa menghapus cache tab aktif!
if (k.includes('"notes","list"') && !k.endsWith(',""]')) cache.delete(k);

// BENAR — selalu gunakan unstable_serialize
const serialized = unstable_serialize(notesKeys.list(scope, ""));
const cached = cache.get(serialized) as { data?: NoteItem[] } | undefined;
```

### 1.3 Jangan `mutate(..., undefined, { revalidate: false })` pada Key Kosong
Memanggil `mutate(key, undefined, { revalidate: false })` pada key yang belum pernah di-fetch membuat SWR menyimpan entry kosong tanpa fetch ulang → `isLoading` terjebak `true` selamanya (*infinite loading*).

**Aturan:** hanya panggil `mutate(key, nextData, { revalidate: false })` jika `cached?.data !== undefined` (atau `Array.isArray(cached?.data)`). Tab yang belum pernah dikunjungi dibiarkan kosong agar fetch normal saat pertama dibuka.

### 1.4 Pindah Tab / Scope (`keepPreviousData` & `dedupingInterval`)
- Jangan pasang `keepPreviousData: true` permanen pada list multi-tab (`useVaultContents`, `useNotes`). Gunakan `keepPreviousData: Boolean(search)`.
- Jangan pasang `dedupingInterval` berdurasi menit pada list yang bisa di-evict (`cache.delete`). SWR menyimpan timestamp dedupe secara terpisah dari `cache`, sehingga `cache.delete` + `dedupingInterval` panjang memblokir fetch ulang. Gunakan `dedupingInterval: 1_500`–`2_000 ms`.

### 1.5 Sinkronisasi Lintas Tab Saat Create / Update / Delete
Setiap mutasi (`create`, `update`, `delete`) wajib memperbarui **semua tab scope primer yang sudah ada di cache** (`all`, `public`, `private`) — termasuk memindahkan item saat `visibility` berubah antara `private ↔ public` — serta merevalidasi key pencarian non-kosong.

---

## 2. Aturan Sesi Auth & Network (`session.ts` & `client.ts`)

1. **In-memory token mirror**: `session.ts` selalu menyimpan mirror token & user di memori + membungkus `localStorage` dengan `try/catch` agar `QuotaExceededError` di iOS Safari tidak memutus autentikasi.
2. **Jangan logout paksa saat error jaringan**: `refreshAccessTokenRequest()` hanya boleh memanggil `clearSession()` jika server benar-benar menolak refresh token (`401`/`403`) **dan** `getRefreshToken() === refreshToken` (belum diganti oleh login baru).
3. **Bersihkan cache error 401 saat login**: `useLoginMutation.onSuccess` wajib menghapus entry SWR non-auth agar error `"Silakan masuk terlebih dahulu"` dari sebelum login tidak tersisa.
4. **Aborted request bukan network drop**: Interceptor `client.ts` wajib memeriksa `error.code !== "ERR_CANCELED"` sebelum memanggil `failoverToRemote()`.

---

## 3. Aturan Media Cache & Upload Queue (`mediaCache.ts` & `uploadQueue.store.ts`)

1. **IndexedDB di iOS Safari**: Simpan record media sebagai `ArrayBuffer` + `mimeType` (bukan `Blob` mentah) untuk menghindari bug korup `Blob` WebKit iOS.
2. **Tile `<img>` ter-virtualisasi**: Jangan pakai `loading="lazy"` pada `<img>` yang sudah menggunakan `blob:` URL dari RAM, cek `el.complete && el.naturalWidth > 0`, dan selalu sediakan fallback `onError`.
3. **Bulk upload mobile**: Gunakan 1 queue pump ter-serialisasi, lewati `seedFromUploadedFile` / `createObjectURL` preview di mode hemat memori mobile/bulk, segera kosongkan referensi `File` setelah selesai, dan throttle `revalidateVault()`.
