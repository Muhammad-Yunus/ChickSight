import { relations } from 'drizzle-orm';
import {
  integer,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

export interface QuadrantLabels {
  q1: string;
  q2: string;
  q3: string;
  q4: string;
}

export interface DetectedBoxRecord {
  x: number;
  y: number;
  w: number;
  h: number;
  conf: number;
  label: string;
  quadrant: 'Q1' | 'Q2' | 'Q3' | 'Q4';
}

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: text('role').notNull().default('operator'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const sessions = sqliteTable('sessions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const cameraConfigs = sqliteTable('camera_configs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull()
    .unique(),
  name: text('name').notNull().default('reCamera DOC-01'),
  wsUrl: text('ws_url').notNull().default(''),
  mjpegUrl: text('mjpeg_url').notNull().default(''),
  modelName: text('model_name').notNull().default('YOLOv8n-DOC'),
  coordFormat: text('coord_format').notNull().default('center'),
  confidenceThreshold: real('confidence_threshold').notNull().default(0.45),
  targetBoxCapacity: integer('target_box_capacity').notNull().default(100),
  splitX: real('split_x').notNull().default(0.5),
  splitY: real('split_y').notNull().default(0.5),
  quadrantLabels: text('quadrant_labels', { mode: 'json' })
    .$type<QuadrantLabels>()
    .notNull()
    .$defaultFn(() => ({
      q1: 'Kuadran 1 · Kiri-Atas',
      q2: 'Kuadran 2 · Kanan-Atas',
      q3: 'Kuadran 3 · Kiri-Bawah',
      q4: 'Kuadran 4 · Kanan-Bawah',
    })),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const batches = sqliteTable('batches', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  batchCode: text('batch_code').notNull(),
  hatcherySource: text('hatchery_source').notNull().default('Hatchery Unit A'),
  strain: text('strain').notNull().default('Broiler Cobb 500'),
  targetCount: integer('target_count').notNull().default(100),
  countedTotal: integer('counted_total').notNull().default(0),
  q1Count: integer('q1_count').notNull().default(0),
  q2Count: integer('q2_count').notNull().default(0),
  q3Count: integer('q3_count').notNull().default(0),
  q4Count: integer('q4_count').notNull().default(0),
  avgConfidence: real('avg_confidence').notNull().default(0),
  status: text('status').notNull().default('active'),
  notes: text('notes').notNull().default(''),
  startedAt: integer('started_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
});

export const detectionSnapshots = sqliteTable('detection_snapshots', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  batchId: integer('batch_id').references(() => batches.id, {
    onDelete: 'set null',
  }),
  totalCount: integer('total_count').notNull(),
  q1Count: integer('q1_count').notNull(),
  q2Count: integer('q2_count').notNull(),
  q3Count: integer('q3_count').notNull(),
  q4Count: integer('q4_count').notNull(),
  avgConfidence: real('avg_confidence').notNull(),
  inferenceMs: real('inference_ms').notNull().default(0),
  fps: real('fps').notNull().default(0),
  source: text('source').notNull().default('recamera_ws'),
  boxes: text('boxes', { mode: 'json' })
    .$type<DetectedBoxRecord[]>()
    .notNull()
    .$defaultFn(() => []),
  recordedAt: integer('recorded_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const ingestKeys = sqliteTable('ingest_keys', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  label: text('label').notNull(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull().unique(),
  lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const alerts = sqliteTable('alerts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  severity: text('severity').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  sessions: many(sessions),
  cameraConfig: one(cameraConfigs),
  batches: many(batches),
  snapshots: many(detectionSnapshots),
  ingestKeys: many(ingestKeys),
  alerts: many(alerts),
}));

export const batchesRelations = relations(batches, ({ one, many }) => ({
  user: one(users, {
    fields: [batches.userId],
    references: [users.id],
  }),
  snapshots: many(detectionSnapshots),
}));

export const detectionSnapshotsRelations = relations(
  detectionSnapshots,
  ({ one }) => ({
    user: one(users, {
      fields: [detectionSnapshots.userId],
      references: [users.id],
    }),
    batch: one(batches, {
      fields: [detectionSnapshots.batchId],
      references: [batches.id],
    }),
  }),
);
