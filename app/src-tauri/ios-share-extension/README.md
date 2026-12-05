# Panduan Aktifkan Share Sheet Native Android & iOS (Tauri v2 + Sharehub)

FanVault sudah terhubung dengan `tauri-plugin-sharehub` (`0.1.3`) dan halaman konfirmasi `/share`.
Saat menjalankan build native pertama kali (`bun run tauri android init` atau `bun run tauri ios init`), tambahkan konfigurasi berikut pada proyek `gen/` yang dihasilkan:

## 1. Android (`src-tauri/gen/android/app/src/main/AndroidManifest.xml`)
Tambahkan dua `<intent-filter>` di dalam `<activity android:name=".MainActivity" ...>`:

```xml
<intent-filter>
  <action android:name="android.intent.action.SEND" />
  <category android:name="android.intent.category.DEFAULT" />
  <data android:mimeType="image/*" />
  <data android:mimeType="video/*" />
  <data android:mimeType="*/*" />
</intent-filter>
<intent-filter>
  <action android:name="android.intent.action.SEND_MULTIPLE" />
  <category android:name="android.intent.category.DEFAULT" />
  <data android:mimeType="image/*" />
  <data android:mimeType="video/*" />
  <data android:mimeType="*/*" />
</intent-filter>
```

## 2. iOS Share Extension (`src-tauri/gen/apple` di macOS / Xcode)
1. Buka proyek di Xcode lalu tambahkan target **Share Extension** (`com.fanes.fanvault.share`).
2. Salin `ShareViewController.swift`, `Info.plist`, dan `ShareExt.entitlements` dari folder `src-tauri/ios-share-extension/` ke target extension tersebut.
3. Aktifkan App Group **`group.com.fanes.fanvault`** pada target utama (`com.fanes.fanvault`) dan target extension, serta daftarkan URL scheme **`fanvault`** di URL Types target utama agar extension dapat membuka `fanvault://share`.
