import { parseRecameraPayload } from './yoloParser';
import type {
  AlertItem,
  CameraConfig,
  DashboardPayload,
  DetectionSnapshot,
  DiscoveredCameraClient,
  DocBatch,
  UserProfile,
} from '../types';

export type BackendMode = 'nodered' | 'local';

const NODERED_URL_KEY = 'chicksight_nodered_url';
const LOCAL_STORE_KEY = 'chicksight_local_store_v2';

interface StoredUser extends UserProfile {
  passwordHash: string;
  createdAt: string;
}

interface StoredSession {
  tokenHash: string;
  userId: number;
  expiresAt: string;
}

interface LocalStore {
  users: StoredUser[];
  sessions: StoredSession[];
  cameraConfigs: CameraConfig[];
  batches: DocBatch[];
  detectionSnapshots: DetectionSnapshot[];
  alerts: AlertItem[];
  seq: {
    user: number;
    config: number;
    batch: number;
    snapshot: number;
    alert: number;
  };
}

function emptyStore(): LocalStore {
  return {
    users: [],
    sessions: [],
    cameraConfigs: [],
    batches: [],
    detectionSnapshots: [],
    alerts: [],
    seq: { user: 1, config: 1, batch: 1, snapshot: 1, alert: 1 },
  };
}

function readLocalStore(): LocalStore {
  try {
    const raw = localStorage.getItem(LOCAL_STORE_KEY);
    if (!raw) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<LocalStore>;
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      cameraConfigs: Array.isArray(parsed.cameraConfigs) ? parsed.cameraConfigs : [],
      batches: Array.isArray(parsed.batches) ? parsed.batches : [],
      detectionSnapshots: Array.isArray(parsed.detectionSnapshots) ? parsed.detectionSnapshots : [],
      alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
      seq: parsed.seq ?? { user: 1, config: 1, batch: 1, snapshot: 1, alert: 1 },
    };
  } catch {
    return emptyStore();
  }
}

function writeLocalStore(store: LocalStore) {
  localStorage.setItem(LOCAL_STORE_KEY, JSON.stringify(store));
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function randomHex(byteLen = 24): string {
  const arr = new Uint8Array(byteLen);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomHex(16);
  const hash = await sha256Hex(`${salt}:${password}`);
  return `${salt}:${hash}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, expected] = stored.split(':');
  if (!salt || !expected) return false;
  return (await sha256Hex(`${salt}:${password}`)) === expected;
}

export function normalizeNodeRedUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

export function getSavedNodeRedUrl(): string {
  try {
    return normalizeNodeRedUrl(localStorage.getItem(NODERED_URL_KEY) || '');
  } catch {
    return '';
  }
}

export function saveNodeRedUrl(url: string) {
  const normalized = normalizeNodeRedUrl(url);
  if (normalized) {
    localStorage.setItem(NODERED_URL_KEY, normalized);
  } else {
    localStorage.removeItem(NODERED_URL_KEY);
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 5000,
): Promise<Response> {
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function testNodeRedUrl(url: string, timeoutMs = 2000): Promise<boolean> {
  const base = normalizeNodeRedUrl(url);
  if (!base) return false;
  try {
    const res = await fetchWithTimeout(`${base}/api/health`, {}, timeoutMs);
    if (!res.ok) return false;
    const json = (await res.json()) as { ok?: boolean; backend?: string };
    return json.ok === true && json.backend === 'nodered';
  } catch {
    return false;
  }
}

export async function detectBackendOnBoot(): Promise<{ mode: BackendMode; url: string }> {
  if (typeof window === 'undefined') {
    return { mode: 'local', url: '' };
  }

  const saved = getSavedNodeRedUrl();
  const currentCandidates: string[] = [];

  if (window.location.port === '1880') {
    currentCandidates.push(window.location.origin);
  } else if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
    currentCandidates.push(window.location.origin);
  }

  if (window.location.protocol === 'http:' && window.location.hostname) {
    const sameHost1880 = `http://${window.location.hostname}:1880`;
    if (!currentCandidates.includes(sameHost1880)) {
      currentCandidates.push(sameHost1880);
    }
  }

  // Probe current host candidates in parallel first so switching Ethernet -> Wi-Fi auto-binds to the new IP
  const currentResults = await Promise.all(
    currentCandidates.map(async (url) => ((await testNodeRedUrl(url, 1500)) ? url : null)),
  );
  const currentMatch = currentResults.find((u): u is string => u !== null);

  if (saved) {
    if (saved === currentMatch) {
      return { mode: 'nodered', url: saved };
    }
    if (await testNodeRedUrl(saved, 1500)) {
      return { mode: 'nodered', url: saved };
    }
    // Clear stale IP (e.g. old Ethernet IP after moving to Wi-Fi)
    saveNodeRedUrl('');
  }

  if (currentMatch) {
    saveNodeRedUrl(currentMatch);
    return { mode: 'nodered', url: currentMatch };
  }

  return { mode: 'local', url: '' };
}

export async function scanNodeRedServers(): Promise<string[]> {
  if (typeof window === 'undefined') return [];
  const candidates = new Set<string>();
  const saved = getSavedNodeRedUrl();
  if (saved) candidates.add(saved);
  if (window.location.port === '1880') candidates.add(window.location.origin);
  if (window.location.hostname) {
    candidates.add(`http://${window.location.hostname}:1880`);
  }
  candidates.add('http://localhost:1880');
  candidates.add('http://127.0.0.1:1880');
  candidates.add('http://192.168.42.1:1880');
  candidates.add('http://recamera.local:1880');

  const results = await Promise.all(
    Array.from(candidates).map(async (url) => ((await testNodeRedUrl(url, 2000)) ? url : null)),
  );
  return results.filter((u): u is string => u !== null);
}

export function getNodeRedLiveWsUrl(nodeRedUrl: string, token: string): string | null {
  const base = normalizeNodeRedUrl(nodeRedUrl);
  if (!base || !token) return null;
  try {
    const parsed = new URL(base);
    const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${wsProto}//${parsed.host}/ws/live?token=${encodeURIComponent(token)}`;
  } catch {
    return null;
  }
}

function getOrCreateLocalCameraConfig(store: LocalStore, userId: number): CameraConfig {
  const existing = store.cameraConfigs.find((c) => c.userId === userId);
  if (existing) {
    if (existing.lineOrientation !== 'vertical' && existing.lineOrientation !== 'horizontal') {
      existing.lineOrientation = 'horizontal';
    }
    if (
      existing.lineDirection !== 'top_to_bottom' &&
      existing.lineDirection !== 'bottom_to_top' &&
      existing.lineDirection !== 'left_to_right' &&
      existing.lineDirection !== 'right_to_left'
    ) {
      existing.lineDirection =
        existing.lineOrientation === 'vertical' ? 'left_to_right' : 'top_to_bottom';
    }
    return existing;
  }
  const created: CameraConfig = {
    id: store.seq.config++,
    userId,
    name: 'Kamera Prosotan 01',
    wsUrl: '',
    mjpegUrl: '',
    modelName: 'Deteksi DOC Prosotan',
    coordFormat: 'center',
    confidenceThreshold: 0.45,
    targetBoxCapacity: 100,
    lineOrientation: 'horizontal',
    linePosition: 0.55,
    lineDirection: 'top_to_bottom',
    updatedAt: new Date().toISOString(),
  };
  store.cameraConfigs.push(created);
  writeLocalStore(store);
  return created;
}

async function authenticateLocal(store: LocalStore, token: string | null): Promise<StoredUser | null> {
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const nowIso = new Date().toISOString();
  const sess = store.sessions.find((s) => s.tokenHash === tokenHash && s.expiresAt > nowIso);
  if (!sess) return null;
  return store.users.find((u) => u.id === sess.userId) ?? null;
}

export class UnauthorizedError extends Error {
  constructor(message = 'Sesi berakhir, silakan masuk kembali.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

async function handleLocalApi<T>(path: string, init: RequestInit, token: string | null): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const body = typeof init.body === 'string' && init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
  const urlObj = new URL(path, 'http://local');
  const pathname = urlObj.pathname;
  const store = readLocalStore();

  if (pathname === '/api/auth/status' && method === 'GET') {
    return { hasUsers: store.users.length > 0, userCount: store.users.length } as T;
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Email tidak valid');
    if (name.length < 2 || name.length > 80) throw new Error('Nama harus antara 2 hingga 80 karakter');
    if (password.length < 8 || password.length > 128) throw new Error('Kata sandi minimal 8 karakter');
    if (store.users.some((u) => u.email === email)) throw new Error('Email sudah terdaftar');

    const role = store.users.length === 0 ? 'admin' : 'operator';
    const user: StoredUser = {
      id: store.seq.user++,
      email,
      name,
      role,
      passwordHash: await hashPassword(password),
      createdAt: new Date().toISOString(),
    };
    store.users.push(user);
    getOrCreateLocalCameraConfig(store, user.id);

    const rawToken = randomHex(32);
    store.sessions.push({
      tokenHash: await sha256Hex(rawToken),
      userId: user.id,
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
    });
    writeLocalStore(store);
    return {
      token: rawToken,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    } as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const user = store.users.find((u) => u.email === email);
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new Error('Email atau kata sandi salah');
    }
    getOrCreateLocalCameraConfig(store, user.id);
    const rawToken = randomHex(32);
    store.sessions.push({
      tokenHash: await sha256Hex(rawToken),
      userId: user.id,
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
    });
    writeLocalStore(store);
    return {
      token: rawToken,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    } as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    if (token) {
      const th = await sha256Hex(token);
      store.sessions = store.sessions.filter((s) => s.tokenHash !== th);
      writeLocalStore(store);
    }
    return { ok: true } as T;
  }

  const user = await authenticateLocal(store, token);
  if (!user) throw new UnauthorizedError();

  if (pathname === '/api/auth/me' && method === 'GET') {
    return { user: { id: user.id, email: user.email, name: user.name, role: user.role } } as T;
  }

  if (pathname === '/api/camera' && method === 'GET') {
    return getOrCreateLocalCameraConfig(store, user.id) as T;
  }

  if (pathname === '/api/camera' && method === 'PUT') {
    const cfg = getOrCreateLocalCameraConfig(store, user.id);
    if (typeof body.name === 'string' && body.name.trim()) cfg.name = body.name.trim().slice(0, 80);
    if (typeof body.wsUrl === 'string') cfg.wsUrl = body.wsUrl.trim().slice(0, 500);
    if (typeof body.mjpegUrl === 'string') cfg.mjpegUrl = body.mjpegUrl.trim().slice(0, 500);
    if (typeof body.modelName === 'string' && body.modelName.trim()) cfg.modelName = body.modelName.trim().slice(0, 80);
    cfg.coordFormat = body.coordFormat === 'topleft' ? 'topleft' : 'center';
    cfg.confidenceThreshold = Math.min(0.99, Math.max(0.1, Number(body.confidenceThreshold ?? cfg.confidenceThreshold)));
    cfg.targetBoxCapacity = Math.min(2000, Math.max(1, Math.round(Number(body.targetBoxCapacity ?? cfg.targetBoxCapacity))));
    const reqDir = body.lineDirection;
    if (
      reqDir === 'top_to_bottom' ||
      reqDir === 'bottom_to_top' ||
      reqDir === 'left_to_right' ||
      reqDir === 'right_to_left'
    ) {
      cfg.lineDirection = reqDir;
      cfg.lineOrientation =
        reqDir === 'left_to_right' || reqDir === 'right_to_left' ? 'vertical' : 'horizontal';
    } else if (body.lineOrientation === 'vertical' || body.lineOrientation === 'horizontal') {
      cfg.lineOrientation = body.lineOrientation;
      cfg.lineDirection =
        body.lineOrientation === 'vertical' ? 'left_to_right' : 'top_to_bottom';
    }
    cfg.linePosition = Math.min(0.9, Math.max(0.1, Number(body.linePosition ?? cfg.linePosition)));
    cfg.updatedAt = new Date().toISOString();
    writeLocalStore(store);
    return cfg as T;
  }

  if (pathname === '/api/camera/scan' && method === 'POST') {
    const devices: DiscoveredCameraClient[] = [];
    return { devices } as T;
  }

  if (pathname === '/api/batches' && method === 'GET') {
    const rows = store.batches
      .filter((b) => b.userId === user.id)
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
    return rows as T;
  }

  if (pathname === '/api/batches' && method === 'POST') {
    const batchCode =
      typeof body.batchCode === 'string' && body.batchCode.trim()
        ? body.batchCode.trim().slice(0, 64)
        : `SESI-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Math.floor(Math.random() * 900) + 100)}`;
    const hatcherySource =
      typeof body.hatcherySource === 'string' && body.hatcherySource.trim()
        ? body.hatcherySource.trim().slice(0, 80)
        : 'Prosotan Jalur 1';
    const strain =
      typeof body.strain === 'string' && body.strain.trim()
        ? body.strain.trim().slice(0, 80)
        : 'Broiler Cobb 500';
    const targetCount = Math.min(2000, Math.max(1, Math.round(Number(body.targetCount ?? 100))));
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    if (body.activate !== false) {
      const now = new Date().toISOString();
      store.batches.forEach((b) => {
        if (b.userId === user.id && b.status === 'active') {
          b.status = 'completed';
          b.completedAt = now;
        }
      });
    }

    const created: DocBatch = {
      id: store.seq.batch++,
      userId: user.id,
      batchCode,
      hatcherySource,
      strain,
      targetCount,
      countedTotal: 0,
      avgConfidence: 0,
      status: 'active',
      notes,
      startedAt: new Date().toISOString(),
      completedAt: null,
    };
    store.batches.push(created);
    writeLocalStore(store);
    return created as T;
  }

  const patchMatch = pathname.match(/^\/api\/batches\/(\d+)$/);
  if (patchMatch && method === 'PATCH') {
    const id = Number(patchMatch[1]);
    const found = store.batches.find((b) => b.id === id && b.userId === user.id);
    if (!found) throw new Error('Sesi tidak ditemukan');
    if (body.status === 'active' || body.status === 'completed' || body.status === 'flagged') {
      found.status = body.status;
      if (body.status === 'completed' && !found.completedAt) found.completedAt = new Date().toISOString();
    }
    if (typeof body.notes === 'string') found.notes = body.notes.trim().slice(0, 500);
    writeLocalStore(store);
    return found as T;
  }

  if (patchMatch && method === 'DELETE') {
    const id = Number(patchMatch[1]);
    store.batches = store.batches.filter((b) => !(b.id === id && b.userId === user.id));
    writeLocalStore(store);
    return { ok: true } as T;
  }

  if (pathname === '/api/snapshots' && method === 'GET') {
    const lim = Math.min(200, Math.max(1, Number(urlObj.searchParams.get('limit') || 50)));
    const rows = store.detectionSnapshots
      .filter((s) => s.userId === user.id)
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())
      .slice(0, lim);
    return rows as T;
  }

  if (pathname === '/api/snapshots' && method === 'POST') {
    const cfg = getOrCreateLocalCameraConfig(store, user.id);
    const parsed = parseRecameraPayload(body, {
      confidenceThreshold: cfg.confidenceThreshold,
      coordFormat: body.coordFormat === 'topleft' ? 'topleft' : cfg.coordFormat,
    });
    if (!parsed) throw new Error('Payload deteksi tidak valid');

    const crossedDelta = Math.max(0, Math.round(Number(body.crossedDelta ?? 0)));

    const activeBatch =
      store.batches
        .filter((b) => b.userId === user.id && b.status === 'active')
        .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())[0] ?? null;

    const snap: DetectionSnapshot = {
      id: store.seq.snapshot++,
      userId: user.id,
      batchId: activeBatch ? activeBatch.id : null,
      totalCount: parsed.totalCount,
      avgConfidence: parsed.avgConfidence,
      inferenceMs: parsed.inferenceMs,
      fps: parsed.fps,
      source: body.source === 'manual_snapshot' ? 'manual_snapshot' : 'recamera_ws',
      boxes: parsed.boxes,
      recordedAt: new Date().toISOString(),
    };
    store.detectionSnapshots.push(snap);
    if (activeBatch) {
      if (crossedDelta > 0) {
        activeBatch.countedTotal += crossedDelta;
      }
      activeBatch.avgConfidence = parsed.avgConfidence;
    }

    const targetCap = activeBatch ? activeBatch.targetCount : cfg.targetBoxCapacity;
    const effectiveTotal = activeBatch ? activeBatch.countedTotal : parsed.totalCount;
    if (effectiveTotal > targetCap) {
      store.alerts.push({
        id: store.seq.alert++,
        userId: user.id,
        severity: 'critical',
        title: 'Target Sesi DOC Terlampaui',
        message: `Total hitungan mencapai ${effectiveTotal} ekor DOC (target ${targetCap} ekor).`,
        isRead: false,
        createdAt: new Date().toISOString(),
      });
    } else if (parsed.totalCount >= 10) {
      store.alerts.push({
        id: store.seq.alert++,
        userId: user.id,
        severity: 'warning',
        title: 'Kepadatan Tinggi di Prosotan',
        message: `Terdeteksi ${parsed.totalCount} ekor sekaligus di jalur prosotan. Periksa kelancaran luncuran DOC.`,
        isRead: false,
        createdAt: new Date().toISOString(),
      });
    }
    writeLocalStore(store);
    return snap as T;
  }

  if (pathname === '/api/dashboard' && method === 'GET') {
    const cfg = getOrCreateLocalCameraConfig(store, user.id);
    const userBatches = store.batches
      .filter((b) => b.userId === user.id)
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
    const activeBatch = userBatches.find((b) => b.status === 'active') ?? null;
    const userSnaps = store.detectionSnapshots
      .filter((s) => s.userId === user.id)
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime())
      .slice(0, 60);
    const userAlerts = store.alerts
      .filter((a) => a.userId === user.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 20);

    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    const todayTotalCounted = userBatches
      .filter((b) => new Date(b.startedAt) >= startOfDay)
      .reduce((sum, b) => sum + b.countedTotal, 0);

    const dayMap = new Map<string, { label: string; total: number; batches: number; samples: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      dayMap.set(key, {
        label: d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }),
        total: 0,
        batches: 0,
        samples: 0,
      });
    }

    for (const b of userBatches) {
      const k = new Date(b.startedAt).toISOString().slice(0, 10);
      const bucket = dayMap.get(k);
      if (bucket) {
        bucket.total += b.countedTotal;
        bucket.batches += 1;
        bucket.samples += 1;
      }
    }

    if (userBatches.length === 0 && userSnaps.length > 0) {
      for (const s of userSnaps) {
        const k = new Date(s.recordedAt).toISOString().slice(0, 10);
        const bucket = dayMap.get(k);
        if (bucket) {
          bucket.total = Math.max(bucket.total, s.totalCount);
          bucket.samples += 1;
        }
      }
    }

    const payload: DashboardPayload = {
      cameraConfig: cfg,
      activeBatch,
      latestSnapshot: userSnaps[0] ?? null,
      batchesCount: userBatches.length,
      todayTotalCounted,
      dailyTrend: Array.from(dayMap.entries()).map(([date, info]) => ({ date, ...info })),
      recentSnapshots: userSnaps.slice(0, 24).reverse(),
      alerts: userAlerts,
      unreadAlertsCount: userAlerts.filter((a) => !a.isRead).length,
    };
    return payload as T;
  }

  if (pathname === '/api/alerts/read-all' && method === 'PATCH') {
    store.alerts.forEach((a) => {
      if (a.userId === user.id) a.isRead = true;
    });
    writeLocalStore(store);
    return { ok: true } as T;
  }

  if (pathname === '/api/ai/analyze' && method === 'POST') {
    throw new Error('Hubungkan Server Node-RED dengan GEMINI_API_KEY aktif untuk menggunakan AI Inspector.');
  }

  throw new Error(`Endpoint tidak tersedia di mode lokal: ${pathname}`);
}

export async function requestBackend<T>(
  mode: BackendMode,
  nodeRedUrl: string,
  path: string,
  init: RequestInit = {},
  token: string | null = null,
): Promise<T> {
  if (mode === 'local') {
    return handleLocalApi<T>(path, init, token);
  }

  const base = normalizeNodeRedUrl(nodeRedUrl);
  const headers = new Headers(init.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetchWithTimeout(`${base}${path}`, { ...init, headers }, 8000);
  if (res.status === 401) {
    throw new UnauthorizedError();
  }
  if (!res.ok) {
    let message = `Permintaan gagal (${res.status})`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) message = errJson.error;
    } catch {
      // ignore non-json
    }
    throw new Error(message);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await res.json()) as T;
  }
  return (await res.text()) as unknown as T;
}

export async function downloadSnapshotsCsv(
  mode: BackendMode,
  nodeRedUrl: string,
  token: string,
) {
  let csvText = '';
  if (mode === 'nodered' && nodeRedUrl) {
    const base = normalizeNodeRedUrl(nodeRedUrl);
    const res = await fetch(`${base}/api/snapshots/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    csvText = await res.text();
  } else {
    const store = readLocalStore();
    const user = await authenticateLocal(store, token);
    if (!user) return;
    const rows = store.detectionSnapshots
      .filter((s) => s.userId === user.id)
      .sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());
    const header = 'id,recorded_at,batch_id,total_count,avg_confidence_pct,inference_ms,fps,source\n';
    const lines = rows.map((r) =>
      [r.id, r.recordedAt, r.batchId ?? '', r.totalCount, r.avgConfidence, r.inferenceMs, r.fps, r.source].join(','),
    );
    csvText = header + lines.join('\n');
  }

  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `chicksight-doc-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
