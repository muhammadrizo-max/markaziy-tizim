import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify, type JWTPayload } from 'jose';

function getEnvKeySeed(): string | null {
  return (
    process.env.MASTER_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_DATABASE_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.VERCEL_PROJECT_ID?.trim() ||
    process.env.APP_URL?.trim() ||
    null
  );
}

const ENV_SEED = getEnvKeySeed();

const DEV_KEY_FALLBACK = crypto.scryptSync(
  ENV_SEED || 'visioncore-preview-vault-dev',
  'visioncore-master-salt-v1',
  32
);

const FALLBACK_ACCESS_SECRET = ENV_SEED
  ? crypto.scryptSync(ENV_SEED, 'visioncore-jwt-access-v1', 32)
  : crypto.randomBytes(32);

const FALLBACK_REFRESH_SECRET = ENV_SEED
  ? crypto.scryptSync(ENV_SEED, 'visioncore-jwt-refresh-v1', 32)
  : crypto.randomBytes(32);

const FALLBACK_PREAUTH_SECRET = ENV_SEED
  ? crypto.scryptSync(ENV_SEED, 'visioncore-jwt-preauth-v1', 32)
  : crypto.randomBytes(32);

const FALLBACK_SETUP_SECRET = ENV_SEED
  ? crypto.scryptSync(ENV_SEED, 'visioncore-jwt-setup-v1', 32)
  : crypto.randomBytes(32);

function getMasterEncryptionKey(): Buffer {
  const raw = process.env.MASTER_ENCRYPTION_KEY?.trim();
  if (!raw) {
    return DEV_KEY_FALLBACK;
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isUsingEnvMasterKey(): boolean {
  return Boolean(process.env.MASTER_ENCRYPTION_KEY?.trim());
}

function getAccessSecret(): Uint8Array {
  const raw = process.env.JWT_ACCESS_SECRET?.trim();
  return raw ? new TextEncoder().encode(raw) : FALLBACK_ACCESS_SECRET;
}

function getRefreshSecret(): Uint8Array {
  const raw = process.env.JWT_REFRESH_SECRET?.trim();
  return raw ? new TextEncoder().encode(raw) : FALLBACK_REFRESH_SECRET;
}

function getPreAuthSecret(): Uint8Array {
  const raw = process.env.JWT_ACCESS_SECRET?.trim();
  return raw
    ? crypto.createHash('sha256').update(`${raw}:preauth`).digest()
    : FALLBACK_PREAUTH_SECRET;
}

export function getSetupTokenSecret(): Uint8Array {
  const raw = process.env.JWT_ACCESS_SECRET?.trim();
  return raw
    ? crypto.createHash('sha256').update(`${raw}:setup`).digest()
    : FALLBACK_SETUP_SECRET;
}

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export function encryptSecret(plaintext: string): EncryptedPayload {
  const key = getMasterEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('hex'),
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
  };
}

export function decryptSecret(payload: EncryptedPayload): string {
  const key = getMasterEncryptionKey();
  const iv = Buffer.from(payload.iv, 'hex');
  const authTag = Buffer.from(payload.authTag, 'hex');
  const ciphertext = Buffer.from(payload.ciphertext, 'hex');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskApiKey(plaintext: string): string {
  const clean = plaintext.trim();
  if (clean.length <= 4) {
    return '••••';
  }
  return `••••${clean.slice(-4)}`;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export interface AccessTokenClaims extends JWTPayload {
  sub: string;
  username: string;
  sid: string;
  type: 'access';
}

export interface RefreshTokenClaims extends JWTPayload {
  sub: string;
  jti: string;
  family: string;
  type: 'refresh';
}

export interface PreAuthTokenClaims extends JWTPayload {
  sub: string;
  username: string;
  type: 'preauth';
}

export async function signAccessToken(adminId: number, username: string, sessionId: string): Promise<string> {
  return new SignJWT({ username, sid: sessionId, type: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(adminId))
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(getAccessSecret());
}

export async function verifyAccessToken(token: string): Promise<AccessTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, getAccessSecret());
    if (payload.type !== 'access' || !payload.sub) return null;
    return payload as AccessTokenClaims;
  } catch {
    return null;
  }
}

export async function signRefreshToken(adminId: number, tokenId: string, familyId: string): Promise<string> {
  return new SignJWT({ family: familyId, type: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(adminId))
    .setJti(tokenId)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getRefreshSecret());
}

export async function verifyRefreshToken(token: string): Promise<RefreshTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, getRefreshSecret());
    if (payload.type !== 'refresh' || !payload.sub || !payload.jti || !payload.family) return null;
    return payload as RefreshTokenClaims;
  } catch {
    return null;
  }
}

export async function signPreAuthToken(adminId: number, username: string): Promise<string> {
  return new SignJWT({ username, type: 'preauth' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(adminId))
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(getPreAuthSecret());
}

export async function verifyPreAuthToken(token: string): Promise<PreAuthTokenClaims | null> {
  try {
    const { payload } = await jwtVerify(token, getPreAuthSecret());
    if (payload.type !== 'preauth' || !payload.sub) return null;
    return payload as PreAuthTokenClaims;
  } catch {
    return null;
  }
}
