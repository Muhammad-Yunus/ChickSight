<div align="center">

# 🐤 ChickSight

**Real-time Chute (Prosotan) DOC Counter & Hatchery Telemetry PWA**

*Automated day-old chick counting as chicks slide down a hatchery chute from an edge AI camera — powered by a pure React PWA frontend and a full Node-RED backend.*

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

<img src="docs/hero-banner.jpg" alt="ChickSight Chute DOC Counter Showcase" width="100%" />

</div>

---

## Overview

**ChickSight** monitors and counts Day-Old Chicks (DOC) sliding down hatchery chutes (*prosotan*) into grading or packing stations. It pairs with an edge AI camera facing the chute (over port `8090` WebSocket), renders a configurable **counting line** (`horizontal` or `vertical`) directly on the live feed, accumulates line-crossing `trackId` events per counting session without double-counting, triggers congestion or target-reached alerts, and includes a docked AI Inspector sidebar powered by Gemini.

The entire backend runs inside **Node-RED** (`nodered/flows.json`) using only core built-in nodes, while the web application is served **100% as a pure static frontend / installable mobile PWA** with zero Node.js/Express runtime required.

---

## Project Structure

```text
chicksight/
├── docs/
│   ├── hero-banner.jpg              # Modern README hero showcase (chute detection)
│   ├── mobile-pwa.jpg               # Mobile PWA & radar camera pairing preview
│   └── system-architecture.svg      # End-to-end architecture diagram
├── nodered/
│   ├── flows.json                   # Complete Node-RED backend (89 core nodes)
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
│   │   ├── DashboardCharts.tsx      # Bento metric cards, 7-day chute trend & line charts
│   │   ├── LiveCameraHero.tsx       # Live video + object-contain counting line overlay
│   │   ├── PWAComponents.tsx        # Install prompt pill/banner, iOS guide & offline pill
│   │   └── SecondaryViews.tsx       # Camera pairing, chute line calibration, sessions & logs
│   ├── context/
│   │   └── AuthContext.tsx          # Dual-mode auth & Node-RED/local session state
│   ├── hooks/
│   │   └── usePWAInstall.ts         # beforeinstallprompt & iOS standalone detection
│   ├── lib/
│   │   ├── noderedClient.ts         # Node-RED REST/WS client + local browser fallback
│   │   └── yoloParser.ts            # Port-8090 binary/JSON frame & past-line parser
│   ├── App.tsx                      # Bento workspace shell, track-crossing counter & mobile nav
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
   - Faces the DOC chute (*prosotan*) and streams real-time base64 JPEG frames, `resolution: [w, h]`, bounding boxes `[cx, cy, w, h, score, classIdx]`, tracking IDs (`data.tracks`), counting lines (`data.lines`), and inference timing (`perf`).
   - Connects **directly from the browser** via WebSocket (supports AP hotspot `192.168.42.1:8090` and LAN IPs) without proxying heavy Base64 video frames through Node-RED.
2. **Node-RED Full Backend (`nodered/flows.json`, Port `1880`)**
   - **Zero extra palette dependencies** — built exclusively with core Node-RED nodes (`http in`, `http response`, `http request`, `websocket out`, `function`, `file`, `file in`, `inject`, `catch`, `link`).
   - **Auth & Sessions**: Salted SHA-256 password hashing + Bearer token sessions (`/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`).
   - **Chute Counting & Telemetry**: Line-crossing `trackId` accumulator per active DOC session (`/api/batches`), snapshot logging & CSV export (`/api/snapshots`, `/api/snapshots/export`), chute congestion/target alerts (`/api/alerts`), optional HTTP ingest (`/api/ingest/detections`), and lightweight metadata `/ws/live` broadcast.
   - **Persistence**: Automatically persists state to `chicksight-db.json` on disk via core `file` / `file in` nodes.
   - **AI Inspector**: Calls Gemini 2.5 Flash REST API (`/api/ai/analyze`) with live chute telemetry and optional JPEG frame inspection.
3. **Full-Frontend React PWA (Port `3000` / Static `dist/`)**
   - Served completely without a Node/Express backend.
   - Auto-detects Node-RED on port `1880` (or same-origin when hosted inside Node-RED `httpStatic`) and supports seamless local-browser fallback when offline or before Node-RED is linked.
   - Precision `object-contain` canvas rendering ensures the chute counting line and bounding boxes remain aligned across mobile, tablet, and desktop aspect ratios.

<div align="center">
  <img src="docs/mobile-pwa.jpg" alt="ChickSight Mobile PWA and Camera Pairing" width="78%" />
</div>

---

## Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend Framework** | React 19 + TypeScript | Modular UI, live chute canvas overlay, track-crossing counter, dual-mode adapter |
| **Build & Dev Server** | Vite 8 | Fast bundling, pure static output (`dist/`), standalone dev/preview server |
| **Styling & Motion** | Tailwind CSS v4 + Lucide Icons | Warm bento card grid (`#f4f5f0`), canary yellow primary (`#facc15`), dark mode |
| **PWA & Offline** | `vite-plugin-pwa` (Workbox) | Auto-updating Service Worker, install prompt, iOS/Android icons |
| **Backend Engine** | Node-RED (`nodered/flows.json`) | Full REST API, CORS, auth, WebSocket `/ws/live` relay, CSV export, JSON persistence |
| **Edge Vision Stream** | WebSocket `:8090` / MJPEG `:8080` | Real-time DOC bounding boxes, tracking IDs, latency, and JPEG frames |
| **AI Inspector** | Gemini 2.5 Flash (REST via Node-RED) | Chute flow rate, congestion & accuracy inspection |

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
3. On your reCamera **`model`** node, leave **Assign ID to Object**, **Count Object**, and **Draw line for section** **unchecked** so edge YOLO runs at maximum FPS and detection stability — ChickSight runs its own browser-side Multi-Object Tracker and directional counting line configured in the **Kamera & Garis** tab.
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
Or upload the `dist/` directory to any static file host / Nginx server. On the login screen or **Kamera & Garis** tab, enter your Node-RED URL (e.g. `http://192.168.1.50:1880`) or tap **Pindai Node-RED** to connect automatically.

#### Option C: Local Development Server
```bash
npm run dev
```
Starts the pure-frontend Vite server on `http://0.0.0.0:3000`.
