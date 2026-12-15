import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Pool } from 'pg';
import { encryptSecret, maskApiKey } from './crypto.ts';

export type ProjectType = 'telegram_bot' | 'web_app' | 'website';
export type ProjectStatus = 'online' | 'offline' | 'locked';
export type KeyAccessLevel = 'READ_ONLY' | 'ADMIN_CONTROL';
export type AuditSeverity = 'INFO' | 'WARN' | 'CRITICAL';
export type AuditStatus = 'SUCCESS' | 'DENIED' | 'ERROR';

export interface AdminAccountRow {
  id: number;
  username: string;
  password_hash: string;
  totp_secret_encrypted: string;
  totp_iv: string;
  totp_auth_tag: string;
  totp_enabled: boolean;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
}

export interface RefreshSessionRow {
  id: string;
  admin_id: number;
  token_hash: string;
  token_family: string;
  ip_address: string;
  user_agent: string;
  revoked: boolean;
  expires_at: string;
  created_at: string;
}

export interface ProjectRow {
  id: number;
  name: string;
  type: ProjectType;
  api_base_url: string;
  status: ProjectStatus;
  last_latency_ms: number | null;
  last_checked_at: string | null;
  manifest_json: string | null;
  created_at: string;
}

export interface ProjectKeyRow {
  id: number;
  project_id: number;
  access_level: KeyAccessLevel;
  encrypted_key: string;
  iv: string;
  auth_tag: string;
  key_fingerprint: string;
  is_active: boolean;
  revoked_at: string | null;
  created_at: string;
}

export interface IpWhitelistRow {
  id: number;
  ip_or_cidr: string;
  label: string;
  is_active: boolean;
  created_at: string;
}

export interface SecurityStateRow {
  id: number;
  kill_switch_active: boolean;
  activated_at: string | null;
  reason: string | null;
  whitelist_enforced: boolean;
}

export interface AuditLogRow {
  id: number;
  actor_ip: string;
  action: string;
  target_project_id: number | null;
  severity: AuditSeverity;
  status: AuditStatus;
  metadata_json: string;
  created_at: string;
}

const supabaseUrl =
  process.env.SUPABASE_DATABASE_URL?.trim() ||
  process.env.DATABASE_URL?.trim() ||
  process.env.POSTGRES_URL?.trim() ||
  '';
let pgPool: Pool | null = null;
let sqliteDb: DatabaseSync | null = null;
let initPromise: Promise<void> | null = null;

export function getDbEngineName(): 'postgresql' | 'sqlite' {
  return supabaseUrl ? 'postgresql' : 'sqlite';
}

function getSqlite(): DatabaseSync {
  if (!sqliteDb) {
    const dataDir = process.env.VERCEL ? '/tmp' : path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    sqliteDb = new DatabaseSync(path.join(dataDir, 'visioncore.db'));
    sqliteDb.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  }
  return sqliteDb;
}

function getPg(): Pool {
  if (!pgPool) {
    pgPool = new Pool({
      connectionString: supabaseUrl,
      ssl: supabaseUrl.includes('localhost') || supabaseUrl.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: false },
      max: process.env.VERCEL ? 3 : 10,
      connectionTimeoutMillis: 10000,
    });
  }
  return pgPool;
}

export async function ensureDatabaseInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      if (supabaseUrl) {
        const pool = getPg();
        await pool.query(`
          CREATE TABLE IF NOT EXISTS admin_account (
            id SERIAL PRIMARY KEY,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            totp_secret_encrypted TEXT NOT NULL,
            totp_iv TEXT NOT NULL,
            totp_auth_tag TEXT NOT NULL,
            totp_enabled BOOLEAN NOT NULL DEFAULT TRUE,
            failed_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE TABLE IF NOT EXISTS refresh_sessions (
            id TEXT PRIMARY KEY,
            admin_id INTEGER NOT NULL REFERENCES admin_account(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            token_family TEXT NOT NULL,
            ip_address TEXT NOT NULL,
            user_agent TEXT NOT NULL,
            revoked BOOLEAN NOT NULL DEFAULT FALSE,
            expires_at TIMESTAMPTZ NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE TABLE IF NOT EXISTS projects (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK (type IN ('telegram_bot', 'web_app', 'website')),
            api_base_url TEXT NOT NULL,
            is_simulator BOOLEAN NOT NULL DEFAULT FALSE,
            status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline', 'locked')),
            last_latency_ms INTEGER,
            last_checked_at TIMESTAMPTZ,
            manifest_json TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          ALTER TABLE projects ADD COLUMN IF NOT EXISTS manifest_json TEXT;
          CREATE TABLE IF NOT EXISTS project_keys (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            access_level TEXT NOT NULL CHECK (access_level IN ('READ_ONLY', 'ADMIN_CONTROL')),
            encrypted_key TEXT NOT NULL,
            iv TEXT NOT NULL,
            auth_tag TEXT NOT NULL,
            key_fingerprint TEXT NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            revoked_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE(project_id, access_level)
          );
          CREATE TABLE IF NOT EXISTS ip_whitelist (
            id SERIAL PRIMARY KEY,
            ip_or_cidr TEXT NOT NULL UNIQUE,
            label TEXT NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT TRUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          CREATE TABLE IF NOT EXISTS system_security_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            kill_switch_active BOOLEAN NOT NULL DEFAULT FALSE,
            activated_at TIMESTAMPTZ,
            reason TEXT,
            whitelist_enforced BOOLEAN NOT NULL DEFAULT FALSE
          );
          CREATE TABLE IF NOT EXISTS audit_logs (
            id SERIAL PRIMARY KEY,
            actor_ip TEXT NOT NULL,
            action TEXT NOT NULL,
            target_project_id INTEGER,
            severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARN', 'CRITICAL')),
            status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'DENIED', 'ERROR')),
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          INSERT INTO system_security_state (id, kill_switch_active, whitelist_enforced)
          VALUES (1, FALSE, FALSE) ON CONFLICT (id) DO NOTHING;
          DELETE FROM audit_logs
          WHERE action = 'SIMULATOR_NODE_REGISTERED'
             OR target_project_id IN (SELECT id FROM projects WHERE is_simulator = TRUE OR api_base_url LIKE '/sim/%');
          DELETE FROM projects WHERE is_simulator = TRUE OR api_base_url LIKE '/sim/%';
        `);
      } else {
        const db = getSqlite();
        db.exec(`
          CREATE TABLE IF NOT EXISTS admin_account (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            totp_secret_encrypted TEXT NOT NULL,
            totp_iv TEXT NOT NULL,
            totp_auth_tag TEXT NOT NULL,
            totp_enabled INTEGER NOT NULL DEFAULT 1,
            failed_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE IF NOT EXISTS refresh_sessions (
            id TEXT PRIMARY KEY,
            admin_id INTEGER NOT NULL REFERENCES admin_account(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            token_family TEXT NOT NULL,
            ip_address TEXT NOT NULL,
            user_agent TEXT NOT NULL,
            revoked INTEGER NOT NULL DEFAULT 0,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK (type IN ('telegram_bot', 'web_app', 'website')),
            api_base_url TEXT NOT NULL,
            is_simulator INTEGER NOT NULL DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'offline', 'locked')),
            last_latency_ms INTEGER,
            last_checked_at TEXT,
            manifest_json TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE IF NOT EXISTS project_keys (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            access_level TEXT NOT NULL CHECK (access_level IN ('READ_ONLY', 'ADMIN_CONTROL')),
            encrypted_key TEXT NOT NULL,
            iv TEXT NOT NULL,
            auth_tag TEXT NOT NULL,
            key_fingerprint TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            revoked_at TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            UNIQUE(project_id, access_level)
          );
          CREATE TABLE IF NOT EXISTS ip_whitelist (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ip_or_cidr TEXT NOT NULL UNIQUE,
            label TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE IF NOT EXISTS system_security_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            kill_switch_active INTEGER NOT NULL DEFAULT 0,
            activated_at TEXT,
            reason TEXT,
            whitelist_enforced INTEGER NOT NULL DEFAULT 0
          );
          CREATE TABLE IF NOT EXISTS audit_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            actor_ip TEXT NOT NULL,
            action TEXT NOT NULL,
            target_project_id INTEGER,
            severity TEXT NOT NULL CHECK (severity IN ('INFO', 'WARN', 'CRITICAL')),
            status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'DENIED', 'ERROR')),
            metadata_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT OR IGNORE INTO system_security_state (id, kill_switch_active, whitelist_enforced)
          VALUES (1, 0, 0);
          DELETE FROM audit_logs
          WHERE action = 'SIMULATOR_NODE_REGISTERED'
             OR target_project_id IN (SELECT id FROM projects WHERE is_simulator = 1 OR api_base_url LIKE '/sim/%');
          DELETE FROM projects WHERE is_simulator = 1 OR api_base_url LIKE '/sim/%';
        `);

        const cols = db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>;
        if (!cols.some((c) => c.name === 'manifest_json')) {
          db.exec('ALTER TABLE projects ADD COLUMN manifest_json TEXT;');
        }
      }
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function toBool(v: unknown): boolean {
  return v === true || v === 1 || v === '1';
}

function mapAdminRow(row: Record<string, unknown>): AdminAccountRow {
  return {
    id: Number(row.id),
    username: String(row.username),
    password_hash: String(row.password_hash),
    totp_secret_encrypted: String(row.totp_secret_encrypted),
    totp_iv: String(row.totp_iv),
    totp_auth_tag: String(row.totp_auth_tag),
    totp_enabled: toBool(row.totp_enabled),
    failed_attempts: Number(row.failed_attempts ?? 0),
    locked_until: row.locked_until ? String(row.locked_until) : null,
    created_at: String(row.created_at),
  };
}

function mapProjectRow(row: Record<string, unknown>): ProjectRow {
  return {
    id: Number(row.id),
    name: String(row.name),
    type: row.type as ProjectType,
    api_base_url: String(row.api_base_url),
    status: row.status as ProjectStatus,
    last_latency_ms: row.last_latency_ms !== null && row.last_latency_ms !== undefined ? Number(row.last_latency_ms) : null,
    last_checked_at: row.last_checked_at ? String(row.last_checked_at) : null,
    manifest_json: row.manifest_json ? String(row.manifest_json) : null,
    created_at: String(row.created_at),
  };
}

function mapProjectKeyRow(row: Record<string, unknown>): ProjectKeyRow {
  return {
    id: Number(row.id),
    project_id: Number(row.project_id),
    access_level: row.access_level as KeyAccessLevel,
    encrypted_key: String(row.encrypted_key),
    iv: String(row.iv),
    auth_tag: String(row.auth_tag),
    key_fingerprint: String(row.key_fingerprint),
    is_active: toBool(row.is_active),
    revoked_at: row.revoked_at ? String(row.revoked_at) : null,
    created_at: String(row.created_at),
  };
}

export async function getAdminAccount(): Promise<AdminAccountRow | null> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM admin_account ORDER BY id ASC LIMIT 1');
    return res.rows[0] ? mapAdminRow(res.rows[0]) : null;
  }
  const row = getSqlite().prepare('SELECT * FROM admin_account ORDER BY id ASC LIMIT 1').get() as Record<string, unknown> | undefined;
  return row ? mapAdminRow(row) : null;
}

export async function createAdminAccount(params: {
  username: string;
  passwordHash: string;
  totpSecretPlain: string;
}): Promise<AdminAccountRow> {
  await ensureDatabaseInitialized();
  const encTotp = encryptSecret(params.totpSecretPlain);
  if (supabaseUrl) {
    const res = await getPg().query(
      `INSERT INTO admin_account (username, password_hash, totp_secret_encrypted, totp_iv, totp_auth_tag, totp_enabled)
       VALUES ($1, $2, $3, $4, $5, TRUE) RETURNING *`,
      [params.username, params.passwordHash, encTotp.ciphertext, encTotp.iv, encTotp.authTag]
    );
    return mapAdminRow(res.rows[0]);
  }
  const stmt = getSqlite().prepare(
    `INSERT INTO admin_account (username, password_hash, totp_secret_encrypted, totp_iv, totp_auth_tag, totp_enabled)
     VALUES (?, ?, ?, ?, ?, 1)`
  );
  const info = stmt.run(params.username, params.passwordHash, encTotp.ciphertext, encTotp.iv, encTotp.authTag);
  const row = getSqlite().prepare('SELECT * FROM admin_account WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<string, unknown>;
  return mapAdminRow(row);
}

export async function updateAdminAuthFailures(adminId: number, failedAttempts: number, lockedUntil: string | null): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('UPDATE admin_account SET failed_attempts = $1, locked_until = $2 WHERE id = $3', [
      failedAttempts,
      lockedUntil,
      adminId,
    ]);
    return;
  }
  getSqlite()
    .prepare('UPDATE admin_account SET failed_attempts = ?, locked_until = ? WHERE id = ?')
    .run(failedAttempts, lockedUntil, adminId);
}

export async function createRefreshSession(params: {
  id: string;
  adminId: number;
  tokenHash: string;
  tokenFamily: string;
  ipAddress: string;
  userAgent: string;
  expiresAt: string;
}): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query(
      `INSERT INTO refresh_sessions (id, admin_id, token_hash, token_family, ip_address, user_agent, revoked, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7)`,
      [params.id, params.adminId, params.tokenHash, params.tokenFamily, params.ipAddress, params.userAgent, params.expiresAt]
    );
    return;
  }
  getSqlite()
    .prepare(
      `INSERT INTO refresh_sessions (id, admin_id, token_hash, token_family, ip_address, user_agent, revoked, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .run(params.id, params.adminId, params.tokenHash, params.tokenFamily, params.ipAddress, params.userAgent, params.expiresAt);
}

export async function getRefreshSessionByHash(tokenHash: string): Promise<RefreshSessionRow | null> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM refresh_sessions WHERE token_hash = $1 LIMIT 1', [tokenHash]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      admin_id: Number(r.admin_id),
      token_hash: String(r.token_hash),
      token_family: String(r.token_family),
      ip_address: String(r.ip_address),
      user_agent: String(r.user_agent),
      revoked: toBool(r.revoked),
      expires_at: String(r.expires_at),
      created_at: String(r.created_at),
    };
  }
  const r = getSqlite().prepare('SELECT * FROM refresh_sessions WHERE token_hash = ? LIMIT 1').get(tokenHash) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: String(r.id),
    admin_id: Number(r.admin_id),
    token_hash: String(r.token_hash),
    token_family: String(r.token_family),
    ip_address: String(r.ip_address),
    user_agent: String(r.user_agent),
    revoked: toBool(r.revoked),
    expires_at: String(r.expires_at),
    created_at: String(r.created_at),
  };
}

export async function revokeRefreshSessionById(id: string): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('UPDATE refresh_sessions SET revoked = TRUE WHERE id = $1', [id]);
    return;
  }
  getSqlite().prepare('UPDATE refresh_sessions SET revoked = 1 WHERE id = ?').run(id);
}

export async function revokeRefreshFamily(familyId: string): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('UPDATE refresh_sessions SET revoked = TRUE WHERE token_family = $1', [familyId]);
    return;
  }
  getSqlite().prepare('UPDATE refresh_sessions SET revoked = 1 WHERE token_family = ?').run(familyId);
}

async function listProjectsInternal(): Promise<ProjectRow[]> {
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM projects ORDER BY id ASC');
    return res.rows.map(mapProjectRow);
  }
  const rows = getSqlite().prepare('SELECT * FROM projects ORDER BY id ASC').all() as Record<string, unknown>[];
  return rows.map(mapProjectRow);
}

export async function listProjects(): Promise<ProjectRow[]> {
  await ensureDatabaseInitialized();
  return listProjectsInternal();
}

export async function getProjectById(id: number): Promise<ProjectRow | null> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM projects WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? mapProjectRow(res.rows[0]) : null;
  }
  const row = getSqlite().prepare('SELECT * FROM projects WHERE id = ? LIMIT 1').get(id) as Record<string, unknown> | undefined;
  return row ? mapProjectRow(row) : null;
}

export async function getProjectKeys(projectId: number): Promise<ProjectKeyRow[]> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM project_keys WHERE project_id = $1 ORDER BY access_level ASC', [projectId]);
    return res.rows.map(mapProjectKeyRow);
  }
  const rows = getSqlite()
    .prepare('SELECT * FROM project_keys WHERE project_id = ? ORDER BY access_level ASC')
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapProjectKeyRow);
}

export async function getAllProjectKeys(): Promise<ProjectKeyRow[]> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM project_keys ORDER BY project_id ASC');
    return res.rows.map(mapProjectKeyRow);
  }
  const rows = getSqlite().prepare('SELECT * FROM project_keys ORDER BY project_id ASC').all() as Record<string, unknown>[];
  return rows.map(mapProjectKeyRow);
}

async function upsertProjectKeyInternal(params: {
  projectId: number;
  accessLevel: KeyAccessLevel;
  plainKey: string;
}): Promise<void> {
  const enc = encryptSecret(params.plainKey);
  const fingerprint = maskApiKey(params.plainKey);
  if (supabaseUrl) {
    await getPg().query(
      `INSERT INTO project_keys (project_id, access_level, encrypted_key, iv, auth_tag, key_fingerprint, is_active, revoked_at)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE, NULL)
       ON CONFLICT (project_id, access_level) DO UPDATE SET
         encrypted_key = EXCLUDED.encrypted_key,
         iv = EXCLUDED.iv,
         auth_tag = EXCLUDED.auth_tag,
         key_fingerprint = EXCLUDED.key_fingerprint,
         is_active = TRUE,
         revoked_at = NULL`,
      [params.projectId, params.accessLevel, enc.ciphertext, enc.iv, enc.authTag, fingerprint]
    );
    return;
  }
  getSqlite()
    .prepare(
      `INSERT INTO project_keys (project_id, access_level, encrypted_key, iv, auth_tag, key_fingerprint, is_active, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, NULL)
       ON CONFLICT (project_id, access_level) DO UPDATE SET
         encrypted_key = excluded.encrypted_key,
         iv = excluded.iv,
         auth_tag = excluded.auth_tag,
         key_fingerprint = excluded.key_fingerprint,
         is_active = 1,
         revoked_at = NULL`
    )
    .run(params.projectId, params.accessLevel, enc.ciphertext, enc.iv, enc.authTag, fingerprint);
}

export async function upsertProjectKey(params: {
  projectId: number;
  accessLevel: KeyAccessLevel;
  plainKey: string;
}): Promise<void> {
  await ensureDatabaseInitialized();
  return upsertProjectKeyInternal(params);
}

export async function setProjectKeyActive(projectId: number, accessLevel: KeyAccessLevel, isActive: boolean): Promise<void> {
  await ensureDatabaseInitialized();
  const revokedAt = isActive ? null : new Date().toISOString();
  if (supabaseUrl) {
    await getPg().query(
      'UPDATE project_keys SET is_active = $1, revoked_at = $2 WHERE project_id = $3 AND access_level = $4',
      [isActive, revokedAt, projectId, accessLevel]
    );
    return;
  }
  getSqlite()
    .prepare('UPDATE project_keys SET is_active = ?, revoked_at = ? WHERE project_id = ? AND access_level = ?')
    .run(isActive ? 1 : 0, revokedAt, projectId, accessLevel);
}

export async function createProjectRecord(params: {
  name: string;
  type: ProjectType;
  apiBaseUrl: string;
  status?: ProjectStatus;
  latencyMs?: number | null;
  readOnlyKey?: string;
  adminControlKey?: string;
  manifestJson?: string | null;
}): Promise<ProjectRow> {
  await ensureDatabaseInitialized();
  const initialStatus = params.status ?? 'offline';
  const checkedAt = params.latencyMs !== undefined ? new Date().toISOString() : null;
  let project: ProjectRow;
  if (supabaseUrl) {
    const res = await getPg().query(
      `INSERT INTO projects (name, type, api_base_url, is_simulator, status, last_latency_ms, last_checked_at, manifest_json)
       VALUES ($1, $2, $3, FALSE, $4, $5, $6, $7) RETURNING *`,
      [
        params.name,
        params.type,
        params.apiBaseUrl,
        initialStatus,
        params.latencyMs ?? null,
        checkedAt,
        params.manifestJson ?? null,
      ]
    );
    project = mapProjectRow(res.rows[0]);
  } else {
    const info = getSqlite()
      .prepare(
        `INSERT INTO projects (name, type, api_base_url, is_simulator, status, last_latency_ms, last_checked_at, manifest_json)
         VALUES (?, ?, ?, 0, ?, ?, ?, ?)`
      )
      .run(
        params.name,
        params.type,
        params.apiBaseUrl,
        initialStatus,
        params.latencyMs ?? null,
        checkedAt,
        params.manifestJson ?? null
      );
    const row = getSqlite().prepare('SELECT * FROM projects WHERE id = ?').get(Number(info.lastInsertRowid)) as Record<string, unknown>;
    project = mapProjectRow(row);
  }

  if (params.readOnlyKey?.trim()) {
    await upsertProjectKeyInternal({
      projectId: project.id,
      accessLevel: 'READ_ONLY',
      plainKey: params.readOnlyKey.trim(),
    });
  }
  if (params.adminControlKey?.trim()) {
    await upsertProjectKeyInternal({
      projectId: project.id,
      accessLevel: 'ADMIN_CONTROL',
      plainKey: params.adminControlKey.trim(),
    });
  }
  return project;
}

export async function updateProjectRecord(
  projectId: number,
  params: {
    name: string;
    type: ProjectType;
    apiBaseUrl: string;
    manifestJson?: string | null;
  }
): Promise<ProjectRow | null> {
  await ensureDatabaseInitialized();
  const includeManifest = params.manifestJson !== undefined;
  if (supabaseUrl) {
    const res = includeManifest
      ? await getPg().query(
          `UPDATE projects SET name = $1, type = $2, api_base_url = $3, manifest_json = $4 WHERE id = $5 RETURNING *`,
          [params.name, params.type, params.apiBaseUrl, params.manifestJson ?? null, projectId]
        )
      : await getPg().query(
          `UPDATE projects SET name = $1, type = $2, api_base_url = $3 WHERE id = $4 RETURNING *`,
          [params.name, params.type, params.apiBaseUrl, projectId]
        );
    return res.rows[0] ? mapProjectRow(res.rows[0]) : null;
  }
  if (includeManifest) {
    getSqlite()
      .prepare('UPDATE projects SET name = ?, type = ?, api_base_url = ?, manifest_json = ? WHERE id = ?')
      .run(params.name, params.type, params.apiBaseUrl, params.manifestJson ?? null, projectId);
  } else {
    getSqlite()
      .prepare('UPDATE projects SET name = ?, type = ?, api_base_url = ? WHERE id = ?')
      .run(params.name, params.type, params.apiBaseUrl, projectId);
  }
  const row = getSqlite().prepare('SELECT * FROM projects WHERE id = ? LIMIT 1').get(projectId) as Record<string, unknown> | undefined;
  return row ? mapProjectRow(row) : null;
}

export async function updateProjectStatus(
  projectId: number,
  status: ProjectStatus,
  latencyMs: number | null
): Promise<void> {
  await ensureDatabaseInitialized();
  const checkedAt = new Date().toISOString();
  if (supabaseUrl) {
    await getPg().query(
      'UPDATE projects SET status = $1, last_latency_ms = $2, last_checked_at = $3 WHERE id = $4',
      [status, latencyMs, checkedAt, projectId]
    );
    return;
  }
  getSqlite()
    .prepare('UPDATE projects SET status = ?, last_latency_ms = ?, last_checked_at = ? WHERE id = ?')
    .run(status, latencyMs, checkedAt, projectId);
}

export async function updateProjectManifest(projectId: number, manifestJson: string | null): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('UPDATE projects SET manifest_json = $1 WHERE id = $2', [manifestJson, projectId]);
    return;
  }
  getSqlite().prepare('UPDATE projects SET manifest_json = ? WHERE id = ?').run(manifestJson, projectId);
}

export async function deleteProjectRecord(projectId: number): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('DELETE FROM projects WHERE id = $1', [projectId]);
    return;
  }
  getSqlite().prepare('DELETE FROM projects WHERE id = ?').run(projectId);
}

export async function getSecurityState(): Promise<SecurityStateRow> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM system_security_state WHERE id = 1 LIMIT 1');
    const r = res.rows[0];
    return {
      id: 1,
      kill_switch_active: toBool(r?.kill_switch_active),
      activated_at: r?.activated_at ? String(r.activated_at) : null,
      reason: r?.reason ? String(r.reason) : null,
      whitelist_enforced: toBool(r?.whitelist_enforced),
    };
  }
  const r = getSqlite().prepare('SELECT * FROM system_security_state WHERE id = 1 LIMIT 1').get() as Record<string, unknown>;
  return {
    id: 1,
    kill_switch_active: toBool(r?.kill_switch_active),
    activated_at: r?.activated_at ? String(r.activated_at) : null,
    reason: r?.reason ? String(r.reason) : null,
    whitelist_enforced: toBool(r?.whitelist_enforced),
  };
}

export async function triggerKillSwitchInDb(reason: string): Promise<void> {
  await ensureDatabaseInitialized();
  const now = new Date().toISOString();
  if (supabaseUrl) {
    await getPg().query('UPDATE system_security_state SET kill_switch_active = TRUE, activated_at = $1, reason = $2 WHERE id = 1', [
      now,
      reason,
    ]);
    await getPg().query('UPDATE project_keys SET is_active = FALSE, revoked_at = $1', [now]);
    await getPg().query("UPDATE projects SET status = 'locked'");
    return;
  }
  const db = getSqlite();
  db.prepare('UPDATE system_security_state SET kill_switch_active = 1, activated_at = ?, reason = ? WHERE id = 1').run(now, reason);
  db.prepare('UPDATE project_keys SET is_active = 0, revoked_at = ?').run(now);
  db.prepare("UPDATE projects SET status = 'locked'").run();
}

export async function restoreKillSwitchInDb(): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('UPDATE system_security_state SET kill_switch_active = FALSE, activated_at = NULL, reason = NULL WHERE id = 1');
    await getPg().query('UPDATE project_keys SET is_active = TRUE, revoked_at = NULL');
    await getPg().query("UPDATE projects SET status = 'online'");
    return;
  }
  const db = getSqlite();
  db.prepare('UPDATE system_security_state SET kill_switch_active = 0, activated_at = NULL, reason = NULL WHERE id = 1').run();
  db.prepare('UPDATE project_keys SET is_active = 1, revoked_at = NULL').run();
  db.prepare("UPDATE projects SET status = 'online'").run();
}

export async function setWhitelistEnforced(enforced: boolean): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('UPDATE system_security_state SET whitelist_enforced = $1 WHERE id = 1', [enforced]);
    return;
  }
  getSqlite().prepare('UPDATE system_security_state SET whitelist_enforced = ? WHERE id = 1').run(enforced ? 1 : 0);
}

export async function listIpWhitelist(): Promise<IpWhitelistRow[]> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query('SELECT * FROM ip_whitelist ORDER BY id ASC');
    return res.rows.map((r) => ({
      id: Number(r.id),
      ip_or_cidr: String(r.ip_or_cidr),
      label: String(r.label),
      is_active: toBool(r.is_active),
      created_at: String(r.created_at),
    }));
  }
  const rows = getSqlite().prepare('SELECT * FROM ip_whitelist ORDER BY id ASC').all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: Number(r.id),
    ip_or_cidr: String(r.ip_or_cidr),
    label: String(r.label),
    is_active: toBool(r.is_active),
    created_at: String(r.created_at),
  }));
}

export async function addIpWhitelistEntry(ipOrCidr: string, label: string): Promise<IpWhitelistRow> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    const res = await getPg().query(
      `INSERT INTO ip_whitelist (ip_or_cidr, label, is_active) VALUES ($1, $2, TRUE)
       ON CONFLICT (ip_or_cidr) DO UPDATE SET label = EXCLUDED.label, is_active = TRUE RETURNING *`,
      [ipOrCidr, label]
    );
    const r = res.rows[0];
    return {
      id: Number(r.id),
      ip_or_cidr: String(r.ip_or_cidr),
      label: String(r.label),
      is_active: toBool(r.is_active),
      created_at: String(r.created_at),
    };
  }
  getSqlite()
    .prepare(
      `INSERT INTO ip_whitelist (ip_or_cidr, label, is_active) VALUES (?, ?, 1)
       ON CONFLICT (ip_or_cidr) DO UPDATE SET label = excluded.label, is_active = 1`
    )
    .run(ipOrCidr, label);
  const r = getSqlite().prepare('SELECT * FROM ip_whitelist WHERE ip_or_cidr = ?').get(ipOrCidr) as Record<string, unknown>;
  return {
    id: Number(r.id),
    ip_or_cidr: String(r.ip_or_cidr),
    label: String(r.label),
    is_active: toBool(r.is_active),
    created_at: String(r.created_at),
  };
}

export async function deleteIpWhitelistEntry(id: number): Promise<void> {
  await ensureDatabaseInitialized();
  if (supabaseUrl) {
    await getPg().query('DELETE FROM ip_whitelist WHERE id = $1', [id]);
    return;
  }
  getSqlite().prepare('DELETE FROM ip_whitelist WHERE id = ?').run(id);
}

async function writeAuditLogInternal(params: {
  actorIp: string;
  action: string;
  targetProjectId?: number | null;
  severity: AuditSeverity;
  status: AuditStatus;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const serialized = JSON.stringify(params.metadata ?? {});
  if (supabaseUrl) {
    await getPg().query(
      `INSERT INTO audit_logs (actor_ip, action, target_project_id, severity, status, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [params.actorIp, params.action, params.targetProjectId ?? null, params.severity, params.status, serialized]
    );
    return;
  }
  getSqlite()
    .prepare(
      `INSERT INTO audit_logs (actor_ip, action, target_project_id, severity, status, metadata_json)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(params.actorIp, params.action, params.targetProjectId ?? null, params.severity, params.status, serialized);
}

export async function writeAuditLog(params: {
  actorIp: string;
  action: string;
  targetProjectId?: number | null;
  severity: AuditSeverity;
  status: AuditStatus;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await ensureDatabaseInitialized();
  return writeAuditLogInternal(params);
}

export async function listAuditLogs(options: {
  severity?: string;
  limit?: number;
}): Promise<AuditLogRow[]> {
  await ensureDatabaseInitialized();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 300);
  const sev = options.severity && ['INFO', 'WARN', 'CRITICAL'].includes(options.severity) ? options.severity : null;

  if (supabaseUrl) {
    const res = sev
      ? await getPg().query('SELECT * FROM audit_logs WHERE severity = $1 ORDER BY id DESC LIMIT $2', [sev, limit])
      : await getPg().query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT $1', [limit]);
    return res.rows.map((r) => ({
      id: Number(r.id),
      actor_ip: String(r.actor_ip),
      action: String(r.action),
      target_project_id: r.target_project_id !== null && r.target_project_id !== undefined ? Number(r.target_project_id) : null,
      severity: r.severity as AuditSeverity,
      status: r.status as AuditStatus,
      metadata_json: String(r.metadata_json ?? '{}'),
      created_at: String(r.created_at),
    }));
  }

  const rows = sev
    ? (getSqlite().prepare('SELECT * FROM audit_logs WHERE severity = ? ORDER BY id DESC LIMIT ?').all(sev, limit) as Record<string, unknown>[])
    : (getSqlite().prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[]);

  return rows.map((r) => ({
    id: Number(r.id),
    actor_ip: String(r.actor_ip),
    action: String(r.action),
    target_project_id: r.target_project_id !== null && r.target_project_id !== undefined ? Number(r.target_project_id) : null,
    severity: r.severity as AuditSeverity,
    status: r.status as AuditStatus,
    metadata_json: String(r.metadata_json ?? '{}'),
    created_at: String(r.created_at),
  }));
}

export function generateSessionUuid(): string {
  return crypto.randomUUID();
}
