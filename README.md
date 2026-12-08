<div align="center">

# 🐤 ChickSight

**Real-time 4-Quadrant DOC Chick Counter & Hatchery Telemetry PWA**

*Automated day-old chick counting inside 4-compartment cardboard boxes from an overhead AI camera — powered by a pure React PWA frontend and a full Node-RED backend.*

<p>
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=000" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-Strict-3178C6?style=for-the-badge&logo=typescript&logoColor=fff" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=fff" alt="Vite 8" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=fff" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Node--RED-Backend-8F0000?style=for-the-badge&logo=nodered&logoColor=fff" alt="Node-RED Backend" />
  <img src="https://img.shields.io/badge/PWA-Installable-facc15?style=for-the-badge&logo=pwa&logoColor=000" alt="Installable PWA" />
  <img src="https://img.shields.io/badge/Gemini_2.5-AI_Inspector-4285F4?style=for-the-badge&logo=googlegemini&logoColor=fff" alt="Gemini 2.5 AI Inspector" />
</p>

<br />

<img src="docs/hero-banner.jpg" alt="ChickSight 4-Quadrant DOC Counter Showcase" width="100%" />

</div>

---

## Overview

**ChickSight** monitors and counts Day-Old Chicks (DOC) distributed across standard 4-quadrant (`Q1`–`Q4`) cardboard transport boxes in poultry hatcheries. It pairs with an overhead AI edge camera (such as Seeed Studio reCamera over port `8090` WebSocket), maps normalized detections onto live `Q1`–`Q4` compartments, tracks batch throughput and box capacity alerts, and includes a docked AI Inspector sidebar powered by Gemini.

The entire backend runs inside **Node-RED** (`nodered/flows.json`) using only core built-in nodes, while the web application is served **100% as a pure static frontend / installable mobile PWA** with zero Node.js/Express runtime required.

---

## Project Structure

```text
chicksight/
├── docs/
│   ├── hero-banner.jpg              # Modern README hero showcase
│   ├── mobile-pwa.jpg               # Mobile PWA & radar camera pairing preview
│   └── system-architecture.svg      # End-to-end architecture diagram
├── nodered/
│   ├── flows.json                   # Complete Node-RED backend (84 core nodes)
│   └── README.md                    # Node-RED import & configuration guide
├── public/
│   ├── apple-touch-icon.png         # iOS home screen icon (180x180)
│   ├── icon.svg                     # Brand vector mark
│   ├── pwa-192x192.png              # Android/PWA manifest icon
│   ├── pwa-512x512.png              # Splash/PWA manifest icon
│   └── pwa-maskable-512x512.png     # Adaptive safe-zone maskable icon
├── src/
│   ├── components/
│   │   ├── AiAssistantSidebar.tsx   # Docked AI Inspector chat (mobile bottom sheet)
│   │   ├── AuthScreen.tsx           # Operator auth + Node-RED server connector
│   │   ├── DashboardCharts.tsx      # Q1-Q4 cards, 7-day clusters & telemetry charts
│   │   ├── LiveCameraHero.tsx       # Live video + object-contain 4-quadrant overlay
│   │   ├── PWAComponents.tsx        # Install prompt pill/banner, iOS guide & offline pill
│   │   └── SecondaryViews.tsx       # Camera pairing, quadrant calibration, batches & logs
│   ├── context/
│   │   └── AuthContext.tsx          # Dual-mode auth & Node-RED/local session state
│   ├── hooks/
│   │   └── usePWAInstall.ts         # beforeinstallprompt & iOS standalone detection
│   ├── lib/
│   │   ├── noderedClient.ts         # Node-RED REST/WS client + local browser fallback
│   │   └── yoloParser.ts            # Port-8090 binary/JSON frame & Q1-Q4 parser
│   ├── App.tsx                      # Bento workspace shell, WS listeners & mobile nav
│   ├── index.css                    # Tailwind CSS v4 entry & theme tokens
│   ├── main.tsx                     # App mount + Service Worker registration
│   └── types.ts                     # Shared TypeScript interfaces
├── index.html                       # Mobile viewport & PWA meta tags
├── metadata.json                    # App metadata
├── package.json                     # Pure-frontend Vite scripts & dependencies
├── tsconfig.json                    # TypeScript config (+ vite-plugin-pwa types)
└── vite.config.ts                   # Vite 8 + VitePWA Workbox configuration
```

---

## Apps System Architecture

<div align="center">
  <img src="docs/system-architecture.svg" alt="ChickSight System Architecture Diagram" width="100%" />
</div>

### How Data Flows

1. **Edge Camera (`ws://<camera-ip>:8090`)**
   - Streams real-time base64 JPEG frames, `resolution: [w, h]`, bounding boxes `[cx, cy, w, h, score, classIdx]`, tracking IDs, and inference timing (`perf`).
   - Can connect directly to the browser via WebSocket (supports AP hotspot `192.168.42.1:8090` and LAN IPs) **and/or** directly into Node-RED's `:8090` WebSocket listener.
2. **Node-RED Full Backend (`nodered/flows.json`, Port `1880`)**
   - **Zero extra palette dependencies** — built exclusively with core Node-RED nodes (`http in`, `http response`, `http request`, `websocket in/out`, `function`, `file`, `file in`, `inject`, `catch`, `link`).
   - **Auth & Sessions**: Salted SHA-256 password hashing + Bearer token sessions (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`).
   - **Telemetry & Batches**: CRUD for DOC cardboard batches (`/api/batches`), camera calibration (`/api/camera`), snapshot logging & CSV export (`/api/snapshots`, `/api/snapshots/export`), capacity/huddling alerts (`/api/alerts`), and `/ws/live` broadcast relay.
   - **Persistence**: Automatically persists state to `chicksight-db.json` on disk via core `file` / `file in` nodes.
   - **AI Inspector**: Calls Gemini 2.5 Flash REST API (`/api/ai/analyze`) with live `Q1`–`Q4` telemetry and optional JPEG frame inspection.
3. **Full-Frontend React PWA (Port `3000` / Static `dist/`)**
   - Served completely without a Node/Express backend.
   - Auto-detects Node-RED on port `1880` (or same-origin when hosted inside Node-RED `httpStatic`) and supports seamless local-browser fallback when offline or before Node-RED is linked.
   - Precision `object-contain` canvas rendering ensures `Q1`–`Q4` divider crosshairs and bounding boxes never drift across mobile, tablet, and desktop aspect ratios.

<div align="center">
  <img src="docs/mobile-pwa.jpg" alt="ChickSight Mobile PWA and Camera Pairing" width="78%" />
</div>

---

## Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend Framework** | React 19 + TypeScript | Modular UI, live camera canvas overlay, dual-mode client adapter |
| **Build & Dev Server** | Vite 8 | Fast bundling, pure static output (`dist/`), standalone dev/preview server |
| **Styling & Motion** | Tailwind CSS v4 + Lucide Icons | Warm bento card grid (`#f4f5f0`), canary yellow primary (`#facc15`), dark mode |
| **PWA & Offline** | `vite-plugin-pwa` (Workbox) | Auto-updating Service Worker, install prompt, iOS/Android icons |
| **Backend Engine** | Node-RED (`nodered/flows.json`) | Full REST API, CORS, auth, WebSocket `/ws/live` relay, CSV export, JSON persistence |
| **Edge Vision Stream** | WebSocket `:8090` / MJPEG `:8080` | Real-time DOC bounding boxes, tracks, latency, and JPEG frames |
| **AI Inspector** | Gemini 2.5 Flash (REST via Node-RED) | Hatchery density & quadrant distribution analysis |

---

## How to Build

### Prerequisites

- **Node.js** `>= 20` (and `npm` or `bun`)
- **Node-RED** `>= 3.x` (for the backend flow on port `1880`)

### 1. Install Frontend Dependencies & Type-Check

```bash
npm install
npm run lint
```

### 2. Build Production Static Frontend

```bash
npm run build
```

This generates the complete, self-contained static PWA bundle inside `dist/` (including `dist/manifest.webmanifest`, `dist/sw.js`, and all assets).

---

## How to Deploy

### Step 1 — Deploy the Node-RED Backend

1. Open your Node-RED editor (`http://<your-server-ip>:1880`).
2. Open the top-right menu → **Import** → select **`nodered/flows.json`** → click **Import**.
3. *(Optional)* To point Node-RED directly at a remote camera, double-click the **`reCamera Stream (:8090)`** node and update `ws://127.0.0.1:8090` to your camera IP (e.g., `ws://192.168.42.1:8090`).
4. *(Optional)* To enable the AI Inspector chat, export `GEMINI_API_KEY` in the environment running Node-RED.
5. Click **Deploy**. Verify health at `http://<your-server-ip>:1880/api/health`.

### Step 2 — Serve the Frontend (Choose Any Option)

#### Option A: Serve Directly from Node-RED (Single-Process Deployment)
Serve `dist/` directly from Node-RED so frontend and backend share the exact same origin (`http://<server-ip>:1880/`):
1. Copy the built `dist/` folder to your server (e.g. `/opt/chicksight/dist`).
2. Set `httpStatic: '/opt/chicksight/dist'` in Node-RED's `settings.js` and restart Node-RED.
3. Open `http://<server-ip>:1880` — ChickSight auto-connects to Node-RED with zero extra configuration.

#### Option B: Serve Standalone via Vite Preview / Static Web Server (Nginx, Caddy, Cloudflare Pages, Vercel)
```bash
# Run built static preview on port 3000
npm run start
```
Or upload the `dist/` directory to any static file host / Nginx server. On the login screen or **Kamera & Sekat** tab, enter your Node-RED URL (e.g. `http://192.168.1.50:1880`) or tap **Pindai Node-RED** to connect automatically.

#### Option C: Local Development Server
```bash
npm run dev
```
Starts the pure-frontend Vite server on `http://0.0.0.0:3000`.
