import net from 'node:net';
import type { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from './crypto.ts';
import { getSecurityState, listIpWhitelist, writeAuditLog } from './db.ts';

export interface AuthenticatedRequest extends Request {
  admin?: {
    id: number;
    username: string;
    sessionId: string;
  };
  clientIp?: string;
}

export function normalizeClientIp(req: Request): string {
  const raw = req.ip || req.socket.remoteAddress || '127.0.0.1';
  if (raw === '::1') return '127.0.0.1';
  if (raw.startsWith('::ffff:')) return raw.slice(7);
  return raw;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let result = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    result = (result << 8) | n;
  }
  return result >>> 0;
}

export function ipMatchesRule(clientIp: string, rule: string): boolean {
  const trimmed = rule.trim();
  if (!trimmed) return false;
  if (trimmed === clientIp) return true;

  if (trimmed.includes('/')) {
    const [networkIp, prefixRaw] = trimmed.split('/');
    const prefix = Number(prefixRaw);
    if (net.isIPv4(clientIp) && net.isIPv4(networkIp) && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
      const clientInt = ipv4ToInt(clientIp);
      const netInt = ipv4ToInt(networkIp);
      if (clientInt === null || netInt === null) return false;
      const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
      return (clientInt & mask) === (netInt & mask);
    }
  }
  return false;
}

export function validateExternalUrl(rawUrl: string): { valid: boolean; reason?: string; normalized?: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: "API URL manzilini kiriting." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: "Noto'g'ri URL formati (masalan: https://api.domen.uz)." };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: 'Faqat HTTP yoki HTTPS protokollariga ruxsat berilgan.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: "URL manzilida login/parol ko'rsatish taqiqlangan." };
  }
  const hostname = parsed.hostname.toLowerCase();
  const allowLocalNodes = process.env.ALLOW_LOCAL_NODES === 'true';

  if (hostname === '169.254.169.254' || hostname === 'metadata.google.internal') {
    return { valid: false, reason: 'Bulut metadata tarmoq manzillariga ulanish taqiqlangan.' };
  }

  if (
    !allowLocalNodes &&
    (hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '0.0.0.0' ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal'))
  ) {
    return { valid: false, reason: 'Ichki yoki metadata tarmoq manzillariga ulanish taqiqlangan.' };
  }
  if (net.isIPv4(hostname)) {
    const parts = hostname.split('.').map(Number);
    const [a, b] = parts;
    if (a === 169 && b === 254) {
      return { valid: false, reason: 'Metadata IP diapazoniga SSRF himoyasi tufayli ruxsat berilmaydi.' };
    }
    if (
      !allowLocalNodes &&
      (a === 10 ||
        a === 127 ||
        a === 0 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168))
    ) {
      return { valid: false, reason: 'Xususiy IP diapazonlariga SSRF himoyasi tufayli ruxsat berilmaydi.' };
    }
  }
  if (!allowLocalNodes && hostname.includes(':') && (hostname.startsWith('fc') || hostname.startsWith('fd') || hostname.startsWith('fe80'))) {
    return { valid: false, reason: 'Xususiy IPv6 manzillar taqiqlangan.' };
  }
  return { valid: true, normalized: parsed.toString().replace(/\/+$/, '') };
}

export function sanitizeManifestEndpoint(rawEndpoint: string): { valid: boolean; endpoint?: string; reason?: string } {
  const trimmed = String(rawEndpoint || '').trim();
  if (!trimmed) {
    return { valid: false, reason: "Manifest endpoint bo'sh bo'lmasligi kerak." };
  }
  if (trimmed.length > 200) {
    return { valid: false, reason: 'Manifest endpoint uzunligi 200 belgidan oshmasligi kerak.' };
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return { valid: false, reason: "Endpoint bitta '/' bilan boshlanishi shart." };
  }
  if (
    trimmed.includes('://') ||
    trimmed.includes('..') ||
    trimmed.includes('@') ||
    trimmed.includes('\\') ||
    /[\s\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return { valid: false, reason: 'Endpoint tarkibida taqiqlangan belgilar aniqlandi.' };
  }
  if (!/^\/[a-zA-Z0-9._~/?=&%-]*$/.test(trimmed)) {
    return { valid: false, reason: "Endpoint formati noto'g'ri." };
  }
  return { valid: true, endpoint: trimmed };
}

export function isValidIpOrCidr(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (net.isIP(trimmed) !== 0) return true;
  if (trimmed.includes('/')) {
    const [ip, prefixStr] = trimmed.split('/');
    const prefix = Number(prefixStr);
    if (net.isIPv4(ip) && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) return true;
    if (net.isIPv6(ip) && Number.isInteger(prefix) && prefix >= 0 && prefix <= 128) return true;
  }
  return false;
}

interface RateBucket {
  timestamps: number[];
}

const rateBuckets = new Map<string, RateBucket>();

export function createRateLimiter(options: { windowMs: number; maxRequests: number; keyPrefix: string }) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const ip = normalizeClientIp(req);
    const key = `${options.keyPrefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const bucket = rateBuckets.get(key) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

    if (bucket.timestamps.length >= options.maxRequests) {
      rateBuckets.set(key, bucket);
      await writeAuditLog({
        actorIp: ip,
        action: 'RATE_LIMIT_EXCEEDED',
        severity: 'WARN',
        status: 'DENIED',
        metadata: { route: req.originalUrl, limit: options.maxRequests },
      });
      res.status(429).json({
        error: "Juda ko'p urinishlar aniqlandi. Birozdan so'ng qayta urinib ko'ring.",
      });
      return;
    }

    bucket.timestamps.push(now);
    rateBuckets.set(key, bucket);
    next();
  };
}

export function strictCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const appUrl = process.env.APP_URL?.trim();

  let allowed = false;
  if (origin) {
    try {
      const originUrl = new URL(origin);
      const allowedHosts = new Set<string>(['localhost:3000', '127.0.0.1:3000']);
      if (typeof host === 'string' && host) allowedHosts.add(host);
      if (appUrl) {
        try {
          allowedHosts.add(new URL(appUrl).host);
        } catch {
          // ignore malformed APP_URL
        }
      }
      for (const vercelHost of [
        process.env.VERCEL_URL,
        process.env.VERCEL_BRANCH_URL,
        process.env.VERCEL_PROJECT_PRODUCTION_URL,
      ]) {
        if (vercelHost?.trim()) {
          allowedHosts.add(vercelHost.trim().replace(/^https?:\/\//, ''));
        }
      }
      if (allowedHosts.has(originUrl.host)) {
        allowed = true;
      }
    } catch {
      allowed = false;
    }
  }

  if (origin && allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
  }

  if (req.method === 'OPTIONS') {
    if (origin && !allowed) {
      res.status(403).json({ error: 'CORS manzili ruxsat etilmagan.' });
      return;
    }
    res.status(204).end();
    return;
  }

  // CSRF Origin check on mutating API calls
  if (req.path.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (origin && !allowed) {
      res.status(403).json({ error: "Noto'g'ri Origin sarlavhasi (CSRF himoyasi)." });
      return;
    }
    if (!origin && req.headers['x-requested-with'] !== 'XMLHttpRequest') {
      // Allow same-origin curl/server checks only if explicitly requested, otherwise require Origin or X-Requested-With
      const secFetchSite = req.headers['sec-fetch-site'];
      if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
        res.status(403).json({ error: 'Cross-site so\'rov bloklandi.' });
        return;
      }
    }
  }

  next();
}

export async function enforceIpWhitelist(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const clientIp = normalizeClientIp(req);
  req.clientIp = clientIp;

  try {
    const state = await getSecurityState();
    if (!state.whitelist_enforced) {
      next();
      return;
    }

    const rules = await listIpWhitelist();
    const activeRules = rules.filter((r) => r.is_active);
    if (activeRules.length === 0) {
      next();
      return;
    }

    const isAllowed = activeRules.some((r) => ipMatchesRule(clientIp, r.ip_or_cidr));
    if (!isAllowed) {
      await writeAuditLog({
        actorIp: clientIp,
        action: 'IP_WHITELIST_BLOCKED',
        severity: 'CRITICAL',
        status: 'DENIED',
        metadata: { path: req.originalUrl },
      });
      res.status(403).json({
        error: `Kirish rad etildi: ${clientIp} manzili IP Whitelist ro'yxatida yo'q.`,
      });
      return;
    }
    next();
  } catch (error) {
    console.error('Whitelist middleware error:', error);
    res.status(500).json({ error: 'Xavfsizlik tekshiruvida xatolik yuz berdi.' });
  }
}

export async function requireAdminAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const clientIp = normalizeClientIp(req);
  req.clientIp = clientIp;

  const accessToken = req.cookies?.vc_access_token as string | undefined;
  if (!accessToken) {
    res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.', code: 'NO_TOKEN' });
    return;
  }

  const claims = await verifyAccessToken(accessToken);
  if (!claims) {
    res.status(401).json({ error: 'Sessiya muddati tugagan yoki yaroqsiz.', code: 'TOKEN_EXPIRED' });
    return;
  }

  req.admin = {
    id: Number(claims.sub),
    username: String(claims.username),
    sessionId: String(claims.sid),
  };
  next();
}

export function setAuthCookies(
  res: Response,
  tokens: { accessToken?: string; refreshToken?: string; preAuthToken?: string }
): void {
  const baseOptions = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    partitioned: true,
    path: '/',
  };

  if (tokens.accessToken) {
    res.cookie('vc_access_token', tokens.accessToken, {
      ...baseOptions,
      maxAge: 15 * 60 * 1000,
    });
  }
  if (tokens.refreshToken) {
    res.cookie('vc_refresh_token', tokens.refreshToken, {
      ...baseOptions,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }
  if (tokens.preAuthToken) {
    res.cookie('vc_preauth_token', tokens.preAuthToken, {
      ...baseOptions,
      maxAge: 5 * 60 * 1000,
    });
  }
}

export function clearAuthCookies(res: Response): void {
  const clearOpts = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    partitioned: true,
    path: '/',
  };
  res.clearCookie('vc_access_token', clearOpts);
  res.clearCookie('vc_refresh_token', clearOpts);
  res.clearCookie('vc_preauth_token', clearOpts);
}
