# ChickSight DOC — Backend Full Node-RED

Folder ini berisi seluruh flow backend ChickSight DOC Prosotan sehingga aplikasi dapat berjalan **full frontend** (tanpa Express/SQLite backend) dan berkomunikasi langsung dengan **Node-RED**.

## File
- `flows.json` — Flow lengkap Node-RED (menggunakan node bawaan inti Node-RED saja, tanpa perlu install palette tambahan).

## Endpoint & Fitur di `flows.json`
- **Penyimpanan Persisten**: Otomatis memilih lokasi file yang dapat ditulis (`CHICKSIGHT_DB_PATH`, `/home/recamera/ChickSight/chicksight-db.json`, `~/.node-red/chicksight-db.json`, `/data/chicksight-db.json`, `/userdata/chicksight-db.json`, atau `/tmp/chicksight-db.json`) agar aman dari error `EROFS`/`EACCES`, plus fallback aman ke memori `global.chicksight_db`.
- **CORS Preflight & Header**: Aktif untuk semua origin sehingga frontend Vite (`:3000`) maupun PWA dapat mengakses Node-RED (`:1880`) langsung.
- **Autentikasi Operator**: `GET /api/auth/status`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (menggunakan salted SHA-256 & Bearer session token).
- **Kamera & Garis Hitung Prosotan**: `GET /api/camera`, `PUT /api/camera`, `POST /api/camera/scan`, `POST /api/camera/pair`. Posisi garis hitung (`horizontal`/`vertical`), posisi (`10%–90%`), dan arah luncur (`top_to_bottom`, `bottom_to_top`, `left_to_right`, `right_to_left`) dikonfigurasi dan disimpan dari aplikasi frontend.
- **Manajemen Sesi Hitung DOC (Batch)**: `GET /api/batches`, `POST /api/batches`, `PATCH /api/batches/:id`, `DELETE /api/batches/:id` dengan akumulasi otomatis DOC yang melewati garis hitung.
- **Dashboard, Riwayat, Notifikasi & Ekspor CSV**: `GET /api/dashboard`, `POST /api/snapshots`, `GET /api/snapshots`, `GET /api/snapshots/export`, `GET /api/alerts`, `PATCH /api/alerts/read-all`.
- **Sinkronisasi Event Ringan (`/ws/live` & Webhook)**:
  - Stream deteksi & video (`ws://<ip-kamera>:8090`) terhubung **langsung dari browser ke kamera** tanpa di-proxy melalui Node-RED agar latensi rendah, CPU ringan, dan tracking/counting berjalan penuh di browser.
  - Webhook HTTP opsional `POST /api/ingest/detections`
  - WebSocket Server `ws://<ip-nodered>:1880/ws/live` hanya menyiarkan metadata hitungan & peringatan real-time (tanpa gambar Base64).
- **AI Inspector (Opsional)**: `POST /api/ai/analyze` memanggil Gemini REST API jika environment variable `GEMINI_API_KEY` diset di Node-RED.

## Cara Menggunakan
1. Buka editor Node-RED (`http://<ip-server>:1880`).
2. Klik menu pojok kanan atas -> **Import** -> pilih file `nodered/flows.json`, lalu klik **Deploy**.
3. Pada node **`model`** reCamera di Node-RED, **tidak perlu mencentang** *Assign ID to Object*, *Count Object*, dan *Draw line for section* agar FPS dan akurasi deteksi YOLO tetap maksimal; pengaturan garis hitung & arah dilakukan langsung dari tab **Kamera & Garis** di ChickSight.
4. (Opsional) Jika ingin mengaktifkan fitur AI Inspector di Node-RED, set environment variable `GEMINI_API_KEY` sebelum menjalankan Node-RED.
5. (Opsional) Anda juga bisa men-serve hasil build frontend (`dist/`) langsung dari Node-RED dengan mengatur `httpStatic` di `settings.js` ke folder `dist`.
