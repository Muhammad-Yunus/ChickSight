import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from './schema.ts';

type DbInstance = BetterSQLite3Database<typeof schema>;

declare global {
  var _chickSightSqlite: Database.Database | undefined;
  var _chickSightDb: DbInstance | undefined;
  var _chickSightInitDone: boolean | undefined;
}

const SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'operator',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS camera_configs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'reCamera DOC-01',
    ws_url TEXT NOT NULL DEFAULT '',
    mjpeg_url TEXT NOT NULL DEFAULT '',
    model_name TEXT NOT NULL DEFAULT 'YOLOv8n-DOC',
    coord_format TEXT NOT NULL DEFAULT 'center',
    confidence_threshold REAL NOT NULL DEFAULT 0.45,
    target_box_capacity INTEGER NOT NULL DEFAULT 100,
    split_x REAL NOT NULL DEFAULT 0.5,
    split_y REAL NOT NULL DEFAULT 0.5,
    quadrant_labels TEXT NOT NULL DEFAULT '{"q1":"Kuadran 1 · Kiri-Atas","q2":"Kuadran 2 · Kanan-Atas","q3":"Kuadran 3 · Kiri-Bawah","q4":"Kuadran 4 · Kanan-Bawah"}',
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS batches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    batch_code TEXT NOT NULL,
    hatchery_source TEXT NOT NULL DEFAULT 'Hatchery Unit A',
    strain TEXT NOT NULL DEFAULT 'Broiler Cobb 500',
    target_count INTEGER NOT NULL DEFAULT 100,
    counted_total INTEGER NOT NULL DEFAULT 0,
    q1_count INTEGER NOT NULL DEFAULT 0,
    q2_count INTEGER NOT NULL DEFAULT 0,
    q3_count INTEGER NOT NULL DEFAULT 0,
    q4_count INTEGER NOT NULL DEFAULT 0,
    avg_confidence REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    notes TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    completed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS detection_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    batch_id INTEGER REFERENCES batches(id) ON DELETE SET NULL,
    total_count INTEGER NOT NULL,
    q1_count INTEGER NOT NULL,
    q2_count INTEGER NOT NULL,
    q3_count INTEGER NOT NULL,
    q4_count INTEGER NOT NULL,
    avg_confidence REAL NOT NULL,
    inference_ms REAL NOT NULL DEFAULT 0,
    fps REAL NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'recamera_ws',
    boxes TEXT NOT NULL DEFAULT '[]',
    recorded_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ingest_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    key_prefix TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    last_used_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    severity TEXT NOT NULL,
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
`;

function createSqliteDb(): DbInstance {
  if (global._chickSightDb) {
    return global._chickSightDb;
  }

  const dbPath = path.resolve(
    process.cwd(),
    process.env.SQLITE_DB_PATH?.trim() || path.join('data', 'chicksight.db'),
  );
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  if (!global._chickSightSqlite) {
    const sqlite = new Database(dbPath);
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    global._chickSightSqlite = sqlite;
  }

  global._chickSightDb = drizzle(global._chickSightSqlite, { schema });
  return global._chickSightDb;
}

export const db = createSqliteDb();

export async function ensureDbReady(): Promise<void> {
  if (!global._chickSightInitDone && global._chickSightSqlite) {
    global._chickSightSqlite.exec(SCHEMA_SQL);
    global._chickSightInitDone = true;
  }
}
