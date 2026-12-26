/**
 * CHARTSCAN QA — Authentication & Role-Based Access Control (RBAC)
 * Implements real scrypt password hashing with per-user random salt, timing-safe comparison,
 * HMAC-SHA256 signed session tokens, and least-privilege role permissions.
 *
 * Security notes:
 * - Zero hardcoded passwords or backdoor accounts.
 * - First admin account is bootstrapped via POST /api/auth/setup ONLY when no users exist.
 * - Set CHARTSCAN_REQUIRE_AUTH=true and CHARTSCAN_SESSION_SECRET for strict server-side enforcement.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export type UserRole =
  | 'ADMIN'
  | 'HIM_SUPERVISOR'
  | 'QA_REVIEWER'
  | 'SCAN_OPERATOR'
  | 'AUDITOR'
  | 'VIEWER';

export type Permission =
  | 'documents:read'
  | 'documents:ingest'
  | 'documents:review'
  | 'documents:export'
  | 'documents:export_phi'
  | 'config:write'
  | 'audit:read'
  | 'jobs:manage'
  | 'users:manage';

export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  ADMIN: [
    'documents:read',
    'documents:ingest',
    'documents:review',
    'documents:export',
    'documents:export_phi',
    'config:write',
    'audit:read',
    'jobs:manage',
    'users:manage',
  ],
  HIM_SUPERVISOR: [
    'documents:read',
    'documents:ingest',
    'documents:review',
    'documents:export',
    'documents:export_phi',
    'config:write',
    'audit:read',
    'jobs:manage',
  ],
  QA_REVIEWER: [
    'documents:read',
    'documents:review',
    'documents:export',
    'jobs:manage',
  ],
  SCAN_OPERATOR: ['documents:read', 'documents:ingest'],
  AUDITOR: ['documents:read', 'documents:export', 'audit:read'],
  VIEWER: ['documents:read'],
};

export interface UserRecord {
  user_id: string;
  username: string;
  display_name: string;
  role: UserRole;
  salt_hex: string;
  password_hash_hex: string;
  created_at: string;
}

export type PublicUser = Omit<UserRecord, 'salt_hex' | 'password_hash_hex'>;

export interface SessionPayload {
  user_id: string;
  username: string;
  role: UserRole;
  exp: number;
}

export const SESSION_COOKIE_NAME = 'chartscan_session';

export function isAuthRequired(): boolean {
  return process.env.CHARTSCAN_REQUIRE_AUTH === 'true';
}

export function hasPermission(role: UserRole, perm: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(perm) ?? false;
}

export function hashPassword(password: string): { salt_hex: string; password_hash_hex: string } {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, 64);
  return {
    salt_hex: salt.toString('hex'),
    password_hash_hex: derived.toString('hex'),
  };
}

export function verifyPassword(password: string, saltHex: string, expectedHashHex: string): boolean {
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(expectedHashHex, 'hex');
    const actual = crypto.scryptSync(password, salt, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function toPublicUser(user: UserRecord): PublicUser {
  const { salt_hex: _s, password_hash_hex: _h, ...pub } = user;
  return pub;
}

function getSessionSecret(): Buffer {
  const envSecret = process.env.CHARTSCAN_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  // Ephemeral per-process secret for local dev when CHARTSCAN_SESSION_SECRET is unset
  if (!ephemeralSecret) {
    ephemeralSecret = crypto.randomBytes(32);
  }
  return ephemeralSecret;
}

let ephemeralSecret: Buffer | null = null;

export function signSessionToken(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string | undefined): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as SessionPayload;
    if (!payload.user_id || !payload.role || typeof payload.exp !== 'number') return null;
    if (Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export class UserStore {
  private readonly usersPath: string;
  private readonly configDir: string;

  constructor(workspaceDir: string) {
    this.configDir = path.resolve(workspaceDir, 'config');
    this.usersPath = path.join(this.configDir, 'users.json');
  }

  private readAll(): UserRecord[] {
    if (!fs.existsSync(this.usersPath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(this.usersPath, 'utf-8')) as UserRecord[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeAll(users: UserRecord[]) {
    fs.mkdirSync(this.configDir, { recursive: true });
    fs.writeFileSync(this.usersPath, JSON.stringify(users, null, 2), 'utf-8');
  }

  count(): number {
    return this.readAll().length;
  }

  listPublic(): PublicUser[] {
    return this.readAll().map(toPublicUser);
  }

  findByUsername(username: string): UserRecord | null {
    const normalized = username.trim().toLowerCase();
    return this.readAll().find((u) => u.username.toLowerCase() === normalized) ?? null;
  }

  findById(userId: string): UserRecord | null {
    return this.readAll().find((u) => u.user_id === userId) ?? null;
  }

  createUser(opts: {
    username: string;
    display_name?: string;
    password: string;
    role: UserRole;
  }): PublicUser {
    const username = opts.username.trim();
    if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) {
      throw new Error('Username must be 3-40 alphanumeric characters (._- allowed).');
    }
    if (opts.password.length < 10) {
      throw new Error('Password must be at least 10 characters.');
    }
    if (!ROLE_PERMISSIONS[opts.role]) {
      throw new Error('Invalid role.');
    }
    const users = this.readAll();
    if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error('Username already exists.');
    }
    const { salt_hex, password_hash_hex } = hashPassword(opts.password);
    const created: UserRecord = {
      user_id: crypto.randomUUID(),
      username,
      display_name: opts.display_name?.trim() || username,
      role: opts.role,
      salt_hex,
      password_hash_hex,
      created_at: new Date().toISOString(),
    };
    users.push(created);
    this.writeAll(users);
    return toPublicUser(created);
  }
}

export interface AuthenticatedRequest extends Request {
  chartscanUser?: SessionPayload | null;
}

export function attachSession(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  const cookies = parseCookies(req.headers.cookie);
  const authHeader = req.headers.authorization;
  let token = cookies[SESSION_COOKIE_NAME];
  if (!token && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  req.chartscanUser = verifySessionToken(token);
  next();
}

export function requirePermission(perm: Permission) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!isAuthRequired()) {
      // Single-operator demo mode: allow access unless CHARTSCAN_REQUIRE_AUTH=true
      if (req.chartscanUser && !hasPermission(req.chartscanUser.role, perm)) {
        res.status(403).json({ error: `Role ${req.chartscanUser.role} lacks permission ${perm}.` });
        return;
      }
      next();
      return;
    }

    if (!req.chartscanUser) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!hasPermission(req.chartscanUser.role, perm)) {
      res.status(403).json({ error: `Role ${req.chartscanUser.role} lacks permission ${perm}.` });
      return;
    }
    next();
  };
}
