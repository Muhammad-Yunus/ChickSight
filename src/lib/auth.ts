import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, eq, gt } from 'drizzle-orm';
import { db, ensureDbReady } from '../db/index.ts';
import { ingestKeys, sessions, users } from '../db/schema.ts';

export interface AuthenticatedUser {
  id: number;
  email: string;
  name: string;
  role: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
  sessionTokenHash?: string;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function createSessionForUser(userId: number): Promise<{ token: string; expiresAt: Date }> {
  await ensureDbReady();
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return { token, expiresAt };
}

export async function verifyBearerToken(rawToken: string): Promise<{ user: AuthenticatedUser; tokenHash: string } | null> {
  if (!rawToken || rawToken.length < 16) return null;
  await ensureDbReady();
  const tokenHash = hashToken(rawToken);
  const now = new Date();

  const rows = await db
    .select({
      userId: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);

  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    user: {
      id: row.userId,
      email: row.email,
      name: row.name,
      role: row.role,
    },
    tokenHash,
  };
}

export async function verifyIngestKey(rawKey: string): Promise<{ userId: number; keyId: number } | null> {
  if (!rawKey || !rawKey.startsWith('chk_')) return null;
  await ensureDbReady();
  const keyHash = hashToken(rawKey);

  const rows = await db
    .select({
      id: ingestKeys.id,
      userId: ingestKeys.userId,
    })
    .from(ingestKeys)
    .where(eq(ingestKeys.keyHash, keyHash))
    .limit(1);

  if (rows.length === 0) return null;

  await db
    .update(ingestKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(ingestKeys.id, rows[0].id));

  return { userId: rows[0].userId, keyId: rows[0].id };
}

export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    const verified = await verifyBearerToken(token);
    if (!verified) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    req.authUser = verified.user;
    req.sessionTokenHash = verified.tokenHash;
    next();
  } catch (err) {
    console.error('Auth verification error:', err);
    res.status(500).json({ error: 'Authentication check failed' });
  }
}
