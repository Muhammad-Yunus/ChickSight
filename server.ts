import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import express from 'express';
import { and, count, desc, eq } from 'drizzle-orm';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { db, ensureDbReady } from './src/db/index.ts';
import {
  alerts,
  batches,
  cameraConfigs,
  detectionSnapshots,
  ingestKeys,
  sessions,
  users,
} from './src/db/schema.ts';
import {
  type AuthRequest,
  createSessionForUser,
  hashPassword,
  hashToken,
  requireAuth,
  verifyBearerToken,
  verifyIngestKey,
  verifyPassword,
} from './src/lib/auth.ts';
import { scanLocalCameras, type DiscoveredCamera } from './src/lib/cameraScanner.ts';
import { parseRecameraPayload } from './src/lib/yoloParser.ts';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const app = express();

app.use(express.json({ limit: '10mb' }));

// Track live authenticated dashboard WebSocket connections per userId
const liveClients = new Map<number, Set<WebSocket>>();
// Throttle automatic DB persistence from high-FPS WebSocket ingest (1 snapshot / 5s per user)
const lastPersistedAt = new Map<number, number>();
// Server-side cache of recently scanned cameras per userId to prevent arbitrary client URL injection
const discoveredCamerasCache = new Map<number, Map<string, DiscoveredCamera>>();

function addLiveClient(userId: number, ws: WebSocket) {
  let set = liveClients.get(userId);
  if (!set) {
    set = new Set();
    liveClients.set(userId, set);
  }
  set.add(ws);
}

function removeLiveClient(userId: number, ws: WebSocket) {
  const set = liveClients.get(userId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) {
    liveClients.delete(userId);
  }
}

function broadcastToUser(userId: number, payload: unknown) {
  const set = liveClients.get(userId);
  if (!set || set.size === 0) return;
  const serialized = JSON.stringify(payload);
  for (const client of set) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  }
}

function isValidStreamUrl(urlStr: string, allowedProtocols: string[]): boolean {
  if (!urlStr) return true;
  try {
    const parsed = new URL(urlStr);
    return allowedProtocols.includes(parsed.protocol);
  } catch {
    return false;
  }
}

async function getOrCreateCameraConfig(userId: number) {
  await ensureDbReady();
  const existing = await db
    .select()
    .from(cameraConfigs)
    .where(eq(cameraConfigs.userId, userId))
    .limit(1);

  if (existing.length > 0) return existing[0];

  const inserted = await db
    .insert(cameraConfigs)
    .values({
      userId,
      name: 'Kamera Kandang 01',
      wsUrl: '',
      mjpegUrl: '',
      modelName: 'Deteksi DOC',
      coordFormat: 'center',
      confidenceThreshold: 0.45,
      targetBoxCapacity: 100,
      splitX: 0.5,
      splitY: 0.5,
      quadrantLabels: {
        q1: 'Kuadran 1 · Kiri-Atas',
        q2: 'Kuadran 2 · Kanan-Atas',
        q3: 'Kuadran 3 · Kiri-Bawah',
        q4: 'Kuadran 4 · Kanan-Bawah',
      },
    })
    .onConflictDoNothing({ target: cameraConfigs.userId })
    .returning();

  if (inserted.length > 0) return inserted[0];

  const retry = await db
    .select()
    .from(cameraConfigs)
    .where(eq(cameraConfigs.userId, userId))
    .limit(1);
  return retry[0];
}

async function processAndPersistDetection(
  userId: number,
  rawPayload: unknown,
  source: 'recamera_ws' | 'recamera_http' | 'manual_snapshot',
  forcePersist: boolean,
) {
  const config = await getOrCreateCameraConfig(userId);
  const rawRecord = rawPayload && typeof rawPayload === 'object' ? (rawPayload as Record<string, unknown>) : null;
  const effectiveCoordFormat =
    rawRecord?.coordFormat === 'topleft'
      ? 'topleft'
      : config.coordFormat === 'topleft'
        ? 'topleft'
        : 'center';

  const parsed = parseRecameraPayload(rawPayload, {
    confidenceThreshold: config.confidenceThreshold,
    splitX: config.splitX,
    splitY: config.splitY,
    coordFormat: effectiveCoordFormat,
  });

  if (!parsed) return null;

  broadcastToUser(userId, {
    type: 'detection:frame',
    source,
    frame: parsed,
  });

  const nowMs = Date.now();
  const prevMs = lastPersistedAt.get(userId) ?? 0;
  const shouldPersist = forcePersist || nowMs - prevMs >= 5000;

  let savedSnapshot = null;
  if (shouldPersist) {
    lastPersistedAt.set(userId, nowMs);

    const activeBatches = await db
      .select()
      .from(batches)
      .where(and(eq(batches.userId, userId), eq(batches.status, 'active')))
      .orderBy(desc(batches.startedAt))
      .limit(1);

    const activeBatch = activeBatches[0] ?? null;

    const inserted = await db
      .insert(detectionSnapshots)
      .values({
        userId,
        batchId: activeBatch ? activeBatch.id : null,
        totalCount: parsed.totalCount,
        q1Count: parsed.q1Count,
        q2Count: parsed.q2Count,
        q3Count: parsed.q3Count,
        q4Count: parsed.q4Count,
        avgConfidence: parsed.avgConfidence,
        inferenceMs: parsed.inferenceMs,
        fps: parsed.fps,
        source,
        boxes: parsed.boxes,
      })
      .returning();

    savedSnapshot = inserted[0];

    if (activeBatch) {
      await db
        .update(batches)
        .set({
          countedTotal: parsed.totalCount,
          q1Count: parsed.q1Count,
          q2Count: parsed.q2Count,
          q3Count: parsed.q3Count,
          q4Count: parsed.q4Count,
          avgConfidence: parsed.avgConfidence,
        })
        .where(eq(batches.id, activeBatch.id));
    }

    // Check real operational thresholds for alerts
    const targetCap = activeBatch ? activeBatch.targetCount : config.targetBoxCapacity;
    if (parsed.totalCount > targetCap) {
      const alertRows = await db
        .insert(alerts)
        .values({
          userId,
          severity: 'critical',
          title: 'Kapasitas Box DOC Terlampaui',
          message: `Terdeteksi ${parsed.totalCount} ekor DOC (kapasitas target ${targetCap} ekor). Periksa distribusi box segera.`,
        })
        .returning();
      broadcastToUser(userId, { type: 'alert:new', alert: alertRows[0] });
    } else if (parsed.totalCount >= 8) {
      const qCounts = [parsed.q1Count, parsed.q2Count, parsed.q3Count, parsed.q4Count];
      const maxQ = Math.max(...qCounts);
      const minQ = Math.min(...qCounts);
      if (maxQ - minQ >= Math.max(6, Math.round(parsed.totalCount * 0.35))) {
        const alertRows = await db
          .insert(alerts)
          .values({
            userId,
            severity: 'warning',
            title: 'Ketimpangan Kuadran (Huddling)',
            message: `Distribusi tidak merata across 4 kuadran (Q1:${parsed.q1Count}, Q2:${parsed.q2Count}, Q3:${parsed.q3Count}, Q4:${parsed.q4Count}). Cek suhu brooder/ventilasi.`,
          })
          .returning();
        broadcastToUser(userId, { type: 'alert:new', alert: alertRows[0] });
      }
    }
  }

  return { parsed, savedSnapshot };
}

// ---------------- HEALTH & AUTH ----------------

app.get('/api/health', async (_req, res) => {
  try {
    await ensureDbReady();
    res.json({ ok: true, database: 'sqlite' });
  } catch (err) {
    console.error('Healthcheck error:', err);
    res.status(500).json({ ok: false, error: 'Database unavailable' });
  }
});

app.get('/api/auth/status', async (_req, res) => {
  try {
    await ensureDbReady();
    const result = await db.select({ total: count() }).from(users);
    const total = Number(result[0]?.total ?? 0);
    res.json({ hasUsers: total > 0, userCount: total });
  } catch (err) {
    console.error('Auth status error:', err);
    res.status(500).json({ error: 'Failed to check auth status' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    await ensureDbReady();
    const { email, password, name } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanName = typeof name === 'string' ? name.trim() : '';
    const cleanPass = typeof password === 'string' ? password : '';

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Email tidak valid' });
      return;
    }
    if (cleanName.length < 2 || cleanName.length > 80) {
      res.status(400).json({ error: 'Nama harus antara 2 hingga 80 karakter' });
      return;
    }
    if (cleanPass.length < 8 || cleanPass.length > 128) {
      res.status(400).json({ error: 'Kata sandi minimal 8 karakter' });
      return;
    }

    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);

    if (existing.length > 0) {
      res.status(409).json({ error: 'Email sudah terdaftar' });
      return;
    }

    const userCountRows = await db.select({ total: count() }).from(users);
    const isFirstUser = Number(userCountRows[0]?.total ?? 0) === 0;
    const role = isFirstUser ? 'admin' : 'operator';

    const passwordHash = hashPassword(cleanPass);
    const inserted = await db
      .insert(users)
      .values({
        email: cleanEmail,
        name: cleanName,
        passwordHash,
        role,
      })
      .returning({
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
      });

    const newUser = inserted[0];
    await getOrCreateCameraConfig(newUser.id);
    const session = await createSessionForUser(newUser.id);

    res.status(201).json({
      token: session.token,
      user: newUser,
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Gagal mendaftarkan pengguna' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    await ensureDbReady();
    const { email, password } = req.body ?? {};
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPass = typeof password === 'string' ? password : '';

    if (!cleanEmail || !cleanPass) {
      res.status(400).json({ error: 'Email dan kata sandi wajib diisi' });
      return;
    }

    const found = await db
      .select()
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);

    if (found.length === 0 || !verifyPassword(cleanPass, found[0].passwordHash)) {
      res.status(401).json({ error: 'Email atau kata sandi salah' });
      return;
    }

    const userRow = found[0];
    await getOrCreateCameraConfig(userRow.id);
    const session = await createSessionForUser(userRow.id);

    res.json({
      token: session.token,
      user: {
        id: userRow.id,
        email: userRow.email,
        name: userRow.name,
        role: userRow.role,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Gagal masuk ke sistem' });
  }
});

app.post('/api/auth/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    if (req.sessionTokenHash) {
      await db.delete(sessions).where(eq(sessions.tokenHash, req.sessionTokenHash));
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Gagal keluar' });
  }
});

app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
  res.json({ user: req.authUser });
});

// ---------------- CAMERA CONFIG ----------------

app.get('/api/camera', requireAuth, async (req: AuthRequest, res) => {
  try {
    const config = await getOrCreateCameraConfig(req.authUser!.id);
    res.json(config);
  } catch (err) {
    console.error('Get camera config error:', err);
    res.status(500).json({ error: 'Gagal memuat konfigurasi kamera' });
  }
});

app.put('/api/camera', requireAuth, async (req: AuthRequest, res) => {
  try {
    await getOrCreateCameraConfig(req.authUser!.id);
    const body = req.body ?? {};

    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 80) : 'Kamera Kandang 01';
    const wsUrl = typeof body.wsUrl === 'string' ? body.wsUrl.trim().slice(0, 500) : '';
    const mjpegUrl = typeof body.mjpegUrl === 'string' ? body.mjpegUrl.trim().slice(0, 500) : '';
    const modelName = typeof body.modelName === 'string' && body.modelName.trim() ? body.modelName.trim().slice(0, 80) : 'Deteksi DOC';
    const coordFormat = body.coordFormat === 'topleft' ? 'topleft' : 'center';

    if (!isValidStreamUrl(wsUrl, ['ws:', 'wss:'])) {
      res.status(400).json({ error: 'URL WebSocket harus menggunakan protokol ws:// atau wss://' });
      return;
    }
    if (!isValidStreamUrl(mjpegUrl, ['http:', 'https:'])) {
      res.status(400).json({ error: 'URL MJPEG harus menggunakan protokol http:// atau https://' });
      return;
    }

    const confidenceThreshold = Math.min(0.99, Math.max(0.1, Number(body.confidenceThreshold ?? 0.45)));
    const targetBoxCapacity = Math.min(2000, Math.max(1, Math.round(Number(body.targetBoxCapacity ?? 100))));
    const splitX = Math.min(0.9, Math.max(0.1, Number(body.splitX ?? 0.5)));
    const splitY = Math.min(0.9, Math.max(0.1, Number(body.splitY ?? 0.5)));

    const rawLabels = body.quadrantLabels ?? {};
    const quadrantLabels = {
      q1: typeof rawLabels.q1 === 'string' && rawLabels.q1.trim() ? rawLabels.q1.trim().slice(0, 48) : 'Kuadran 1 · Kiri-Atas',
      q2: typeof rawLabels.q2 === 'string' && rawLabels.q2.trim() ? rawLabels.q2.trim().slice(0, 48) : 'Kuadran 2 · Kanan-Atas',
      q3: typeof rawLabels.q3 === 'string' && rawLabels.q3.trim() ? rawLabels.q3.trim().slice(0, 48) : 'Kuadran 3 · Kiri-Bawah',
      q4: typeof rawLabels.q4 === 'string' && rawLabels.q4.trim() ? rawLabels.q4.trim().slice(0, 48) : 'Kuadran 4 · Kanan-Bawah',
    };

    const updated = await db
      .update(cameraConfigs)
      .set({
        name,
        wsUrl,
        mjpegUrl,
        modelName,
        coordFormat,
        confidenceThreshold,
        targetBoxCapacity,
        splitX,
        splitY,
        quadrantLabels,
        updatedAt: new Date(),
      })
      .where(eq(cameraConfigs.userId, req.authUser!.id))
      .returning();

    res.json(updated[0]);
  } catch (err) {
    console.error('Update camera config error:', err);
    res.status(500).json({ error: 'Gagal menyimpan konfigurasi kamera' });
  }
});

app.post('/api/camera/scan', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const devices = await scanLocalCameras();
    const userMap = new Map<string, DiscoveredCamera>();
    for (const dev of devices) {
      userMap.set(dev.deviceId, dev);
    }
    discoveredCamerasCache.set(userId, userMap);
    res.json({ devices });
  } catch (err) {
    console.error('Camera scan error:', err);
    res.status(500).json({ error: 'Gagal memindai kamera di jaringan lokal' });
  }
});

app.post('/api/camera/pair', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    if (!deviceId) {
      res.status(400).json({ error: 'ID perangkat kamera wajib dipilih' });
      return;
    }

    const device = discoveredCamerasCache.get(userId)?.get(deviceId);
    if (!device) {
      res.status(404).json({ error: 'Perangkat kamera tidak ditemukan. Silakan pindai ulang.' });
      return;
    }

    await getOrCreateCameraConfig(userId);
    const updated = await db
      .update(cameraConfigs)
      .set({
        name: device.name,
        wsUrl: device.wsUrl,
        mjpegUrl: device.mjpegUrl,
        modelName: 'Deteksi DOC',
        updatedAt: new Date(),
      })
      .where(eq(cameraConfigs.userId, userId))
      .returning();

    res.json(updated[0]);
  } catch (err) {
    console.error('Camera pair error:', err);
    res.status(500).json({ error: 'Gagal menghubungkan perangkat kamera' });
  }
});

// ---------------- BATCHES ----------------

app.get('/api/batches', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const rows = await db
      .select()
      .from(batches)
      .where(eq(batches.userId, req.authUser!.id))
      .orderBy(desc(batches.startedAt))
      .limit(100);
    res.json(rows);
  } catch (err) {
    console.error('List batches error:', err);
    res.status(500).json({ error: 'Gagal memuat daftar batch DOC' });
  }
});

app.post('/api/batches', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const body = req.body ?? {};
    const batchCode =
      typeof body.batchCode === 'string' && body.batchCode.trim()
        ? body.batchCode.trim().slice(0, 64)
        : `BOX-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(Math.floor(Math.random() * 900) + 100)}`;
    const hatcherySource =
      typeof body.hatcherySource === 'string' && body.hatcherySource.trim()
        ? body.hatcherySource.trim().slice(0, 80)
        : 'Hatchery Unit A';
    const strain =
      typeof body.strain === 'string' && body.strain.trim()
        ? body.strain.trim().slice(0, 80)
        : 'Broiler Cobb 500';
    const targetCount = Math.min(2000, Math.max(1, Math.round(Number(body.targetCount ?? 100))));
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : '';

    // Close previous active batch if user starts a new active box
    if (body.activate !== false) {
      await db
        .update(batches)
        .set({ status: 'completed', completedAt: new Date() })
        .where(and(eq(batches.userId, req.authUser!.id), eq(batches.status, 'active')));
    }

    const inserted = await db
      .insert(batches)
      .values({
        userId: req.authUser!.id,
        batchCode,
        hatcherySource,
        strain,
        targetCount,
        notes,
        status: 'active',
      })
      .returning();

    res.status(201).json(inserted[0]);
  } catch (err) {
    console.error('Create batch error:', err);
    res.status(500).json({ error: 'Gagal membuat batch baru' });
  }
});

app.patch('/api/batches/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID batch tidak valid' });
      return;
    }

    const existing = await db
      .select()
      .from(batches)
      .where(and(eq(batches.id, id), eq(batches.userId, req.authUser!.id)))
      .limit(1);

    if (existing.length === 0) {
      res.status(404).json({ error: 'Batch tidak ditemukan' });
      return;
    }

    const body = req.body ?? {};
    const status =
      body.status === 'active' || body.status === 'completed' || body.status === 'flagged'
        ? body.status
        : existing[0].status;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 500) : existing[0].notes;

    const updated = await db
      .update(batches)
      .set({
        status,
        notes,
        completedAt: status === 'completed' && !existing[0].completedAt ? new Date() : existing[0].completedAt,
      })
      .where(and(eq(batches.id, id), eq(batches.userId, req.authUser!.id)))
      .returning();

    res.json(updated[0]);
  } catch (err) {
    console.error('Update batch error:', err);
    res.status(500).json({ error: 'Gagal memperbarui batch' });
  }
});

app.delete('/api/batches/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID batch tidak valid' });
      return;
    }

    await db
      .delete(batches)
      .where(and(eq(batches.id, id), eq(batches.userId, req.authUser!.id)));

    res.json({ ok: true });
  } catch (err) {
    console.error('Delete batch error:', err);
    res.status(500).json({ error: 'Gagal menghapus batch' });
  }
});

// ---------------- SNAPSHOTS & DASHBOARD TELEMETRY ----------------

app.get('/api/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    const userId = req.authUser!.id;
    const config = await getOrCreateCameraConfig(userId);

    const [activeBatchRows, allBatches, recentSnapshots, alertRows] = await Promise.all([
      db
        .select()
        .from(batches)
        .where(and(eq(batches.userId, userId), eq(batches.status, 'active')))
        .orderBy(desc(batches.startedAt))
        .limit(1),
      db
        .select()
        .from(batches)
        .where(eq(batches.userId, userId))
        .orderBy(desc(batches.startedAt))
        .limit(50),
      db
        .select()
        .from(detectionSnapshots)
        .where(eq(detectionSnapshots.userId, userId))
        .orderBy(desc(detectionSnapshots.recordedAt))
        .limit(60),
      db
        .select()
        .from(alerts)
        .where(eq(alerts.userId, userId))
        .orderBy(desc(alerts.createdAt))
        .limit(20),
    ]);

    const activeBatch = activeBatchRows[0] ?? null;
    const latestSnapshot = recentSnapshots[0] ?? null;

    // Real today's totals
    const startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);

    const todayBatches = allBatches.filter((b) => new Date(b.startedAt) >= startOfDay);
    const todayTotalCounted = todayBatches.reduce((sum, b) => sum + b.countedTotal, 0);

    // Real 7-day trend grouped from recorded batches/snapshots
    const dayMap = new Map<string, { label: string; total: number; q1: number; q2: number; q3: number; q4: number; samples: number }>();
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
      dayMap.set(key, { label, total: 0, q1: 0, q2: 0, q3: 0, q4: 0, samples: 0 });
    }

    for (const b of allBatches) {
      const key = new Date(b.startedAt).toISOString().slice(0, 10);
      const bucket = dayMap.get(key);
      if (bucket) {
        bucket.total += b.countedTotal;
        bucket.q1 += b.q1Count;
        bucket.q2 += b.q2Count;
        bucket.q3 += b.q3Count;
        bucket.q4 += b.q4Count;
        bucket.samples += 1;
      }
    }

    // Fallback: if no batches yet but snapshots exist, reflect real snapshot averages per day
    if (allBatches.length === 0 && recentSnapshots.length > 0) {
      for (const s of recentSnapshots) {
        const key = new Date(s.recordedAt).toISOString().slice(0, 10);
        const bucket = dayMap.get(key);
        if (bucket) {
          bucket.total = Math.max(bucket.total, s.totalCount);
          bucket.q1 = Math.max(bucket.q1, s.q1Count);
          bucket.q2 = Math.max(bucket.q2, s.q2Count);
          bucket.q3 = Math.max(bucket.q3, s.q3Count);
          bucket.q4 = Math.max(bucket.q4, s.q4Count);
          bucket.samples += 1;
        }
      }
    }

    const dailyTrend = Array.from(dayMap.entries()).map(([date, info]) => ({
      date,
      ...info,
    }));

    const unreadAlertsCount = alertRows.filter((a) => !a.isRead).length;

    res.json({
      cameraConfig: config,
      activeBatch,
      latestSnapshot,
      batchesCount: allBatches.length,
      todayTotalCounted,
      dailyTrend,
      recentSnapshots: recentSnapshots.slice(0, 24).reverse(),
      alerts: alertRows,
      unreadAlertsCount,
    });
  } catch (err) {
    console.error('Dashboard fetch error:', err);
    res.status(500).json({ error: 'Gagal memuat data dashboard' });
  }
});

app.post('/api/snapshots', requireAuth, async (req: AuthRequest, res) => {
  try {
    const result = await processAndPersistDetection(
      req.authUser!.id,
      req.body,
      req.body?.source === 'manual_snapshot' ? 'manual_snapshot' : 'recamera_ws',
      true,
    );
    if (!result) {
      res.status(400).json({ error: 'Payload deteksi tidak valid' });
      return;
    }
    res.status(201).json(result.savedSnapshot);
  } catch (err) {
    console.error('Save snapshot error:', err);
    res.status(500).json({ error: 'Gagal menyimpan snapshot deteksi' });
  }
});

app.get('/api/snapshots', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const limitVal = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
    const rows = await db
      .select()
      .from(detectionSnapshots)
      .where(eq(detectionSnapshots.userId, req.authUser!.id))
      .orderBy(desc(detectionSnapshots.recordedAt))
      .limit(limitVal);
    res.json(rows);
  } catch (err) {
    console.error('List snapshots error:', err);
    res.status(500).json({ error: 'Gagal memuat riwayat snapshot' });
  }
});

app.get('/api/snapshots/export', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const rows = await db
      .select()
      .from(detectionSnapshots)
      .where(eq(detectionSnapshots.userId, req.authUser!.id))
      .orderBy(desc(detectionSnapshots.recordedAt))
      .limit(1000);

    const header = 'id,recorded_at,batch_id,total_count,q1_count,q2_count,q3_count,q4_count,avg_confidence_pct,inference_ms,fps,source\n';
    const lines = rows.map((r) =>
      [
        r.id,
        new Date(r.recordedAt).toISOString(),
        r.batchId ?? '',
        r.totalCount,
        r.q1Count,
        r.q2Count,
        r.q3Count,
        r.q4Count,
        r.avgConfidence,
        r.inferenceMs,
        r.fps,
        r.source,
      ].join(','),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="chicksight-doc-log-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(header + lines.join('\n'));
  } catch (err) {
    console.error('Export CSV error:', err);
    res.status(500).json({ error: 'Gagal mengekspor CSV' });
  }
});

// ---------------- INGEST API KEYS & RECAMERA WEBHOOK ----------------

app.get('/api/ingest-keys', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const rows = await db
      .select({
        id: ingestKeys.id,
        label: ingestKeys.label,
        keyPrefix: ingestKeys.keyPrefix,
        lastUsedAt: ingestKeys.lastUsedAt,
        createdAt: ingestKeys.createdAt,
      })
      .from(ingestKeys)
      .where(eq(ingestKeys.userId, req.authUser!.id))
      .orderBy(desc(ingestKeys.createdAt));
    res.json(rows);
  } catch (err) {
    console.error('List ingest keys error:', err);
    res.status(500).json({ error: 'Gagal memuat API key ingest' });
  }
});

app.post('/api/ingest-keys', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim().slice(0, 64)
        : 'reCamera Node-RED';

    const rawKey = `chk_${crypto.randomBytes(24).toString('hex')}`;
    const keyHash = hashToken(rawKey);
    const keyPrefix = rawKey.slice(0, 12);

    const inserted = await db
      .insert(ingestKeys)
      .values({
        userId: req.authUser!.id,
        label,
        keyPrefix,
        keyHash,
      })
      .returning({
        id: ingestKeys.id,
        label: ingestKeys.label,
        keyPrefix: ingestKeys.keyPrefix,
        createdAt: ingestKeys.createdAt,
      });

    res.status(201).json({
      ...inserted[0],
      rawKey,
    });
  } catch (err) {
    console.error('Create ingest key error:', err);
    res.status(500).json({ error: 'Gagal membuat API key ingest' });
  }
});

app.delete('/api/ingest-keys/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'ID tidak valid' });
      return;
    }

    await db
      .delete(ingestKeys)
      .where(and(eq(ingestKeys.id, id), eq(ingestKeys.userId, req.authUser!.id)));

    res.json({ ok: true });
  } catch (err) {
    console.error('Delete ingest key error:', err);
    res.status(500).json({ error: 'Gagal menghapus API key ingest' });
  }
});

// Real reCamera Node-RED HTTP POST endpoint
app.post('/api/ingest/detections', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const rawKey = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : typeof req.query.apiKey === 'string'
        ? req.query.apiKey.trim()
        : '';

    const keyRecord = await verifyIngestKey(rawKey);
    if (!keyRecord) {
      res.status(401).json({ error: 'Invalid or missing ingest API key' });
      return;
    }

    const forcePersist = req.body?.forceSave === true || req.query.save === '1';
    const result = await processAndPersistDetection(
      keyRecord.userId,
      req.body,
      'recamera_http',
      forcePersist,
    );

    if (!result) {
      res.status(400).json({ error: 'Unrecognized reCamera detection payload' });
      return;
    }

    res.json({
      ok: true,
      totalCount: result.parsed.totalCount,
      quadrants: {
        q1: result.parsed.q1Count,
        q2: result.parsed.q2Count,
        q3: result.parsed.q3Count,
        q4: result.parsed.q4Count,
      },
      persisted: Boolean(result.savedSnapshot),
    });
  } catch (err) {
    console.error('Ingest endpoint error:', err);
    res.status(500).json({ error: 'Failed to process detection payload' });
  }
});

// ---------------- ALERTS ----------------

app.get('/api/alerts', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    const rows = await db
      .select()
      .from(alerts)
      .where(eq(alerts.userId, req.authUser!.id))
      .orderBy(desc(alerts.createdAt))
      .limit(30);
    res.json(rows);
  } catch (err) {
    console.error('Fetch alerts error:', err);
    res.status(500).json({ error: 'Gagal memuat notifikasi' });
  }
});

app.patch('/api/alerts/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    await ensureDbReady();
    await db
      .update(alerts)
      .set({ isRead: true })
      .where(eq(alerts.userId, req.authUser!.id));
    res.json({ ok: true });
  } catch (err) {
    console.error('Mark alerts read error:', err);
    res.status(500).json({ error: 'Gagal memperbarui notifikasi' });
  }
});

// ---------------- GEMINI AI INSPECTOR ----------------

app.post('/api/ai/analyze', requireAuth, async (req: AuthRequest, res) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      res.status(503).json({
        error: 'GEMINI_API_KEY belum dikonfigurasi di server Secrets.',
      });
      return;
    }

    const userId = req.authUser!.id;
    const config = await getOrCreateCameraConfig(userId);
    const [activeBatchRows, recentSnaps] = await Promise.all([
      db
        .select()
        .from(batches)
        .where(and(eq(batches.userId, userId), eq(batches.status, 'active')))
        .orderBy(desc(batches.startedAt))
        .limit(1),
      db
        .select()
        .from(detectionSnapshots)
        .where(eq(detectionSnapshots.userId, userId))
        .orderBy(desc(detectionSnapshots.recordedAt))
        .limit(10),
    ]);

    const question =
      typeof req.body?.question === 'string' && req.body.question.trim()
        ? req.body.question.trim().slice(0, 600)
        : 'Evaluasi kepadatan dan keseimbangan distribusi anak ayam DOC di 4 kuadran kardus saat ini.';

    const liveCounts = req.body?.liveCounts ?? null;
    const frameBase64 = typeof req.body?.frameBase64 === 'string' ? req.body.frameBase64 : null;

    const contextSummary = {
      camera: config.name,
      model: config.modelName,
      targetBoxCapacity: config.targetBoxCapacity,
      confidenceThreshold: config.confidenceThreshold,
      activeBatch: activeBatchRows[0] ?? null,
      liveCounts,
      recentSnapshots: recentSnaps.map((s) => ({
        recordedAt: s.recordedAt,
        totalCount: s.totalCount,
        q1: s.q1Count,
        q2: s.q2Count,
        q3: s.q3Count,
        q4: s.q4Count,
        avgConfidence: s.avgConfidence,
        fps: s.fps,
      })),
    };

    const ai = new GoogleGenAI({ apiKey });
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
      {
        text: `Anda adalah AI Inspector ahli hatchery & pemeliharaan anak ayam untuk sistem penghitung DOC (Day-Old Chick) 4-kuadran berbasis kamera.
Jawablah dalam Bahasa Indonesia yang ringkas, mudah dipahami peternak/operator, dan berbasis data nyata di bawah ini. Jangan pernah mengarang angka yang tidak ada di data.

Data Telemetri Kamera Nyata:
${JSON.stringify(contextSummary, null, 2)}

Pertanyaan Operator:
${question}`,
      },
    ];

    if (frameBase64 && frameBase64.startsWith('data:image/jpeg;base64,')) {
      const base64Data = frameBase64.slice('data:image/jpeg;base64,'.length);
      if (base64Data.length < 4_000_000) {
        parts.push({
          inlineData: {
            mimeType: 'image/jpeg',
            data: base64Data,
          },
        });
      }
    }

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts }],
    });

    res.json({
      analysis: response.text || 'Tidak ada respons analisis dari model.',
    });
  } catch (err) {
    console.error('AI analysis error:', err);
    res.status(500).json({ error: 'Gagal menjalankan analisis AI' });
  }
});

// ---------------- HTTP + WEBSOCKET + VITE SERVER ----------------

async function startServer() {
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (request, socket, head) => {
    try {
      const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);

      if (url.pathname === '/ws/live') {
        const token = url.searchParams.get('token') || '';
        const verified = await verifyBearerToken(token);
        if (!verified) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
          const userId = verified.user.id;
          addLiveClient(userId, ws);
          ws.send(JSON.stringify({ type: 'connection:ready', userId }));
          ws.on('close', () => removeLiveClient(userId, ws));
          ws.on('error', () => removeLiveClient(userId, ws));
        });
        return;
      }

      if (url.pathname === '/ws/ingest') {
        const apiKey = url.searchParams.get('apiKey') || '';
        const keyRecord = await verifyIngestKey(apiKey);
        if (!keyRecord) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(request, socket, head, (ws) => {
          ws.send(JSON.stringify({ type: 'ingest:ready', keyId: keyRecord.keyId }));
          ws.on('message', async (raw) => {
            try {
              const str = typeof raw === 'string' ? raw : raw.toString('utf8');
              const parsedJson = JSON.parse(str);
              await processAndPersistDetection(keyRecord.userId, parsedJson, 'recamera_ws', false);
            } catch (err) {
              console.error('WS ingest parse error:', err);
            }
          });
        });
        return;
      }

      const wsProtocol = String(request.headers['sec-websocket-protocol'] || '');
      if (wsProtocol === 'vite-hmr' || wsProtocol === 'vite-ping') {
        // Let Vite middleware's ws listener handle this upgrade
        return;
      }

      socket.destroy();
    } catch (err) {
      console.error('WS upgrade error:', err);
      socket.destroy();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR !== 'true' ? { server } : false,
        ws: { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ChickSight DOC server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
