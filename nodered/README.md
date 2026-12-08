# ChickSight DOC — Backend Full Node-RED

Folder ini berisi seluruh flow backend ChickSight DOC Prosotan sehingga aplikasi dapat berjalan **full frontend** (tanpa Express/SQLite backend) dan berkomunikasi langsung dengan **Node-RED**.

## File
- `flows.json` — Flow lengkap Node-RED (menggunakan node bawaan inti Node-RED saja, tanpa perlu install palette tambahan).

## Endpoint & Fitur di `flows.json`
- **Penyimpanan Persisten**: Otomatis memilih lokasi file yang dapat ditulis (`CHICKSIGHT_DB_PATH`, `~/.node-red/chicksight-db.json`, `/data/chicksight-db.json`, `/userdata/chicksight-db.json`, atau `/tmp/chicksight-db.json`) agar aman dari error `EROFS` pada filesystem read-only (seperti kamera edge/Docker), plus fallback aman ke memori `global.chicksight_db`.
- **CORS Preflight & Header**: Aktif untuk semua origin sehingga frontend Vite (`:3000`) maupun PWA dapat mengakses Node-RED (`:1880`) langsung.
- **Autentikasi Operator**: `GET /api/auth/status`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (menggunakan salted SHA-256 & Bearer session token).
- **Kamera & Garis Hitung Prosotan**: `GET /api/camera`, `PUT /api/camera` (`lineOrientation`, `linePosition`), `POST /api/camera/scan`, `POST /api/camera/pair`.
- **Manajemen Sesi Hitung DOC (Batch)**: `GET /api/batches`, `POST /api/batches`, `PATCH /api/batches/:id`, `DELETE /api/batches/:id` dengan akumulasi otomatis DOC yang melewati garis prosotan (`trackId` line-crossing).
- **Dashboard, Riwayat, Notifikasi & Ekspor CSV**: `GET /api/dashboard`, `POST /api/snapshots`, `GET /api/snapshots`, `GET /api/snapshots/export`, `GET /api/alerts`, `PATCH /api/alerts/read-all`.
- **Bridge Stream Kamera & Live Relay**:
  - Client WebSocket mendengarkan `ws://127.0.0.1:8090` (format standar preview kamera edge)
  - Webhook HTTP `POST /api/ingest/detections`
  - WebSocket Server `ws://<ip-nodered>:1880/ws/live` untuk siaran frame & peringatan real-time ke dashboard.
- **AI Inspector (Opsional)**: `POST /api/ai/analyze` memanggil Gemini REST API jika environment variable `GEMINI_API_KEY` diset di Node-RED.

## Cara Menggunakan
1. Buka editor Node-RED (`http://<ip-server>:1880`).
2. Klik menu pojok kanan atas -> **Import** -> pilih file `nodered/flows.json`, lalu klik **Deploy**.
3. (Opsional) Jika Node-RED berjalan di host terpisah dari kamera, ubah alamat pada node WebSocket client `reCamera Stream (:8090)` ke IP kamera (mis. `ws://192.168.42.1:8090`).
4. (Opsional) Jika ingin mengaktifkan fitur AI Inspector di Node-RED, set environment variable `GEMINI_API_KEY` sebelum menjalankan Node-RED.
5. (Opsional) Anda juga bisa men-serve hasil build frontend (`dist/`) langsung dari Node-RED dengan mengatur `httpStatic` di `settings.js` ke folder `dist`.
