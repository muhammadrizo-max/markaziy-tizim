import express, { type Response } from 'express';
import { generateSecret, generateURI, verify as verifyTotp } from 'otplib';
import QRCode from 'qrcode';
import { jwtVerify, SignJWT } from 'jose';
import {
  decryptSecret,
  getSetupTokenSecret,
  hashPassword,
  isUsingEnvMasterKey,
  sha256Hex,
  signAccessToken,
  signRefreshToken,
  signPreAuthToken,
  verifyPassword,
  verifyPreAuthToken,
  verifyRefreshToken,
} from './crypto.ts';
import {
  addIpWhitelistEntry,
  createAdminAccount,
  createProjectRecord,
  createRefreshSession,
  deleteIpWhitelistEntry,
  deleteProjectRecord,
  generateSessionUuid,
  getAdminAccount,
  getAllProjectKeys,
  getDbEngineName,
  getProjectById,
  getProjectKeys,
  getRefreshSessionByHash,
  getSecurityState,
  listAuditLogs,
  listIpWhitelist,
  listProjects,
  restoreKillSwitchInDb,
  revokeRefreshFamily,
  revokeRefreshSessionById,
  setProjectKeyActive,
  setWhitelistEnforced,
  triggerKillSwitchInDb,
  updateAdminAuthFailures,
  updateProjectManifest,
  updateProjectRecord,
  updateProjectStatus,
  upsertProjectKey,
  writeAuditLog,
  type ProjectType,
} from './db.ts';
import {
  clearAuthCookies,
  createRateLimiter,
  enforceIpWhitelist,
  isValidIpOrCidr,
  normalizeClientIp,
  requireAdminAuth,
  sanitizeManifestEndpoint,
  setAuthCookies,
  validateExternalUrl,
  type AuthenticatedRequest,
} from './security.ts';
import {
  normalizeManifest,
  parseStoredManifest,
  type ProjectManifest,
} from './manifest.ts';
import { dispatchToProjectNode } from './proxy.ts';

async function probeNodeStatusAndManifest(params: {
  baseUrl: string;
  apiKey: string;
  accessLevel: 'READ_ONLY' | 'ADMIN_CONTROL';
}): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  telemetry?: Record<string, unknown>;
  manifest: ProjectManifest | null;
  manifestError?: string;
  error?: string;
}> {
  const statusRes = await dispatchToProjectNode({
    baseUrl: params.baseUrl,
    path: '/status',
    method: 'GET',
    apiKey: params.apiKey,
    accessLevel: params.accessLevel,
  });

  if (!statusRes.ok) {
    return {
      ok: false,
      status: statusRes.status,
      latencyMs: statusRes.latencyMs,
      manifest: null,
      error: String(statusRes.data?.error || 'Tashqi loyiha javob bermadi.'),
    };
  }

  let manifest: ProjectManifest | null = null;
  let manifestError: string | undefined;

  if (statusRes.data && statusRes.data.manifest !== undefined) {
    const check = normalizeManifest(statusRes.data.manifest);
    if (check.valid && check.manifest) {
      manifest = check.manifest;
    } else {
      manifestError = check.error;
    }
  } else {
    const manifestRes = await dispatchToProjectNode({
      baseUrl: params.baseUrl,
      path: '/manifest',
      method: 'GET',
      apiKey: params.apiKey,
      accessLevel: params.accessLevel,
    });
    if (manifestRes.ok) {
      const check = normalizeManifest(manifestRes.data);
      if (check.valid && check.manifest) {
        manifest = check.manifest;
      } else {
        manifestError = check.error;
      }
    }
  }

  return {
    ok: true,
    status: statusRes.status,
    latencyMs: statusRes.latencyMs,
    telemetry: statusRes.data,
    manifest,
    manifestError,
  };
}

export function createApiRouter(_getPort: () => number) {
  const router = express.Router();

  const authRateLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 12,
    keyPrefix: 'auth',
  });

  const sensitiveRateLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    maxRequests: 20,
    keyPrefix: 'sensitive',
  });

  // 1. Auth & System Status (Read-only bootstrap check)
  router.get('/auth/status', async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = normalizeClientIp(req);
    try {
      const [admin, securityState] = await Promise.all([getAdminAccount(), getSecurityState()]);
      const setupRequired = !admin;

      let authenticated = false;
      let adminUsername: string | null = null;
      let preAuthPending = false;

      if (!setupRequired) {
        const accessToken = req.cookies?.vc_access_token as string | undefined;
        if (accessToken) {
          const { verifyAccessToken } = await import('./crypto.ts');
          const claims = await verifyAccessToken(accessToken);
          if (claims) {
            authenticated = true;
            adminUsername = claims.username;
          }
        }
        if (!authenticated && req.cookies?.vc_preauth_token) {
          const pre = await verifyPreAuthToken(String(req.cookies.vc_preauth_token));
          if (pre) {
            preAuthPending = true;
            adminUsername = pre.username;
          }
        }
      }

      res.json({
        setupRequired,
        authenticated,
        preAuthPending,
        adminUsername,
        clientIp,
        securityState: {
          killSwitchActive: securityState.kill_switch_active,
          activatedAt: securityState.activated_at,
          reason: securityState.reason,
          whitelistEnforced: securityState.whitelist_enforced,
          usingEnvMasterKey: isUsingEnvMasterKey(),
          dbEngine: getDbEngineName(),
        },
      });
    } catch (error) {
      console.error('Auth status error:', error);
      res.status(500).json({ error: 'Tizim holatini tekshirishda xatolik yuz berdi.' });
    }
  });

  // 2. First-Run Onboarding: Generate TOTP QR Secret
  router.post('/auth/setup/init', authRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const existingAdmin = await getAdminAccount();
      if (existingAdmin) {
        res.status(403).json({ error: 'Administrator hisobi allaqachon faollashtirilgan.' });
        return;
      }

      const usernameInput = String(req.body?.username || 'admin').trim().slice(0, 48) || 'admin';
      const secret = generateSecret();
      const otpauthUri = generateURI({
        issuer: 'VisionCore Group',
        label: usernameInput,
        secret,
      });
      const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
        width: 240,
        margin: 1,
        color: { dark: '#F1F5F9', light: '#0B0F17' },
      });

      const setupJwt = await new SignJWT({ secret, username: usernameInput })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('10m')
        .sign(getSetupTokenSecret());

      res.cookie('vc_setup_token', setupJwt, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        partitioned: true,
        path: '/',
        maxAge: 10 * 60 * 1000,
      });

      res.json({
        qrDataUrl,
        manualSecret: secret,
        otpauthUri,
      });
    } catch (error) {
      console.error('Setup init error:', error);
      res.status(500).json({ error: '2FA QR kodini yaratishda xatolik yuz berdi.' });
    }
  });

  // 3. First-Run Onboarding: Verify Password + TOTP & Lock Setup
  router.post('/auth/setup/complete', authRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = normalizeClientIp(req);
    try {
      const existingAdmin = await getAdminAccount();
      if (existingAdmin) {
        res.status(403).json({ error: 'Sozlash ustasi qulflangan: admin hisobi mavjud.' });
        return;
      }

      const setupToken = req.cookies?.vc_setup_token as string | undefined;
      if (!setupToken) {
        res.status(400).json({ error: 'Sozlash sessiyasi topilmadi. Qaytadan QR kod yarating.' });
        return;
      }

      let secretFromToken = '';
      try {
        const verified = await jwtVerify(setupToken, getSetupTokenSecret());
        secretFromToken = String(verified.payload.secret || '');
      } catch {
        res.status(400).json({ error: 'Sozlash sessiyasi muddati tugagan.' });
        return;
      }

      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      const totpCode = String(req.body?.totpCode || '').replace(/\s+/g, '');
      const whitelistCurrentIp = Boolean(req.body?.whitelistCurrentIp);

      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) {
        res.status(400).json({ error: 'Login 3-32 belgidan iborat (harf, raqam, _ . -) bo\'lishi kerak.' });
        return;
      }
      if (password.length < 10 || password.length > 128) {
        res.status(400).json({ error: 'Parol kamida 10 ta belgidan iborat bo\'lishi shart.' });
        return;
      }
      if (!/^\d{6}$/.test(totpCode)) {
        res.status(400).json({ error: '6 xonali Google Authenticator kodini kiriting.' });
        return;
      }

      const totpCheck = await verifyTotp({ secret: secretFromToken, token: totpCode });
      if (!totpCheck.valid) {
        res.status(400).json({ error: "Tasdiqlash kodi noto'g'ri. Authenticator vaqtini tekshiring." });
        return;
      }

      const passwordHash = await hashPassword(password);
      const admin = await createAdminAccount({
        username,
        passwordHash,
        totpSecretPlain: secretFromToken,
      });

      if (whitelistCurrentIp && isValidIpOrCidr(clientIp)) {
        await addIpWhitelistEntry(clientIp, 'Asosiy Admin Qurilmasi');
        await setWhitelistEnforced(true);
      }

      const sessionId = generateSessionUuid();
      const familyId = generateSessionUuid();
      const refreshJti = generateSessionUuid();
      const accessToken = await signAccessToken(admin.id, admin.username, sessionId);
      const refreshToken = await signRefreshToken(admin.id, refreshJti, familyId);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      await createRefreshSession({
        id: refreshJti,
        adminId: admin.id,
        tokenHash: sha256Hex(refreshToken),
        tokenFamily: familyId,
        ipAddress: clientIp,
        userAgent: String(req.headers['user-agent'] || 'unknown').slice(0, 200),
        expiresAt,
      });

      res.clearCookie('vc_setup_token', {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        partitioned: true,
        path: '/',
      });
      setAuthCookies(res, { accessToken, refreshToken });

      await writeAuditLog({
        actorIp: clientIp,
        action: 'ADMIN_INITIALIZED',
        severity: 'CRITICAL',
        status: 'SUCCESS',
        metadata: { username: admin.username, whitelistCurrentIp },
      });

      res.json({
        success: true,
        username: admin.username,
      });
    } catch (error) {
      console.error('Setup complete error:', error);
      res.status(500).json({ error: 'Admin hisobini yaratishda xatolik yuz berdi.' });
    }
  });

  // 4. Login Step 1: Username & Password -> Issues short PreAuth cookie for 2FA
  router.post('/auth/login', enforceIpWhitelist, authRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = normalizeClientIp(req);
    try {
      const admin = await getAdminAccount();
      if (!admin) {
        res.status(400).json({ error: 'Tizim hali sozlanmagan. Onboarding jarayonini yakunlang.' });
        return;
      }

      if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
        await writeAuditLog({
          actorIp: clientIp,
          action: 'LOGIN_LOCKED_ATTEMPT',
          severity: 'WARN',
          status: 'DENIED',
        });
        res.status(423).json({
          error: "Hisob vaqtincha bloklangan (ko'p xato urinish). Birozdan so'ng urinib ko'ring.",
        });
        return;
      }

      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');

      const validUser = username === admin.username;
      const validPass = validUser ? await verifyPassword(password, admin.password_hash) : false;

      if (!validUser || !validPass) {
        const nextAttempts = admin.failed_attempts + 1;
        const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 10 * 60 * 1000).toISOString() : null;
        await updateAdminAuthFailures(admin.id, nextAttempts, lockedUntil);
        await writeAuditLog({
          actorIp: clientIp,
          action: 'LOGIN_PASSWORD_FAILED',
          severity: nextAttempts >= 5 ? 'CRITICAL' : 'WARN',
          status: 'DENIED',
          metadata: { attempts: nextAttempts },
        });
        res.status(401).json({ error: "Login yoki parol noto'g'ri." });
        return;
      }

      await updateAdminAuthFailures(admin.id, 0, null);
      const preAuthToken = await signPreAuthToken(admin.id, admin.username);
      setAuthCookies(res, { preAuthToken });

      await writeAuditLog({
        actorIp: clientIp,
        action: 'LOGIN_PASSWORD_VERIFIED',
        severity: 'INFO',
        status: 'SUCCESS',
      });

      res.json({
        requires2fa: true,
        username: admin.username,
      });
    } catch (error) {
      console.error('Login error:', error);
      res.status(500).json({ error: 'Kirishda ichki xatolik yuz berdi.' });
    }
  });

  // 5. Login Step 2: Mandatory TOTP 2FA Verification -> Access + Refresh Cookies
  router.post('/auth/verify-2fa', enforceIpWhitelist, authRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = normalizeClientIp(req);
    try {
      const preAuthCookie = req.cookies?.vc_preauth_token as string | undefined;
      if (!preAuthCookie) {
        res.status(401).json({ error: 'Avval login va parolni kiriting.' });
        return;
      }

      const preClaims = await verifyPreAuthToken(preAuthCookie);
      if (!preClaims) {
        res.status(401).json({ error: '2FA bosqichi muddati tugagan. Qaytadan kiring.' });
        return;
      }

      const admin = await getAdminAccount();
      if (!admin || String(admin.id) !== preClaims.sub) {
        res.status(401).json({ error: 'Administrator topilmadi.' });
        return;
      }

      if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
        res.status(423).json({ error: 'Hisob vaqtincha bloklangan.' });
        return;
      }

      const totpCode = String(req.body?.totpCode || '').replace(/\s+/g, '');
      if (!/^\d{6}$/.test(totpCode)) {
        res.status(400).json({ error: '6 xonali Google Authenticator kodini kiriting.' });
        return;
      }

      // Decrypt TOTP secret in memory only
      const totpSecret = decryptSecret({
        ciphertext: admin.totp_secret_encrypted,
        iv: admin.totp_iv,
        authTag: admin.totp_auth_tag,
      });

      const totpResult = await verifyTotp({ secret: totpSecret, token: totpCode });
      if (!totpResult.valid) {
        const nextAttempts = admin.failed_attempts + 1;
        const lockedUntil = nextAttempts >= 5 ? new Date(Date.now() + 10 * 60 * 1000).toISOString() : null;
        await updateAdminAuthFailures(admin.id, nextAttempts, lockedUntil);
        await writeAuditLog({
          actorIp: clientIp,
          action: 'LOGIN_2FA_FAILED',
          severity: 'CRITICAL',
          status: 'DENIED',
          metadata: { attempts: nextAttempts },
        });
        res.status(401).json({ error: "2FA tasdiqlash kodi noto'g'ri." });
        return;
      }

      await updateAdminAuthFailures(admin.id, 0, null);

      const sessionId = generateSessionUuid();
      const familyId = generateSessionUuid();
      const refreshJti = generateSessionUuid();
      const accessToken = await signAccessToken(admin.id, admin.username, sessionId);
      const refreshToken = await signRefreshToken(admin.id, refreshJti, familyId);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      await createRefreshSession({
        id: refreshJti,
        adminId: admin.id,
        tokenHash: sha256Hex(refreshToken),
        tokenFamily: familyId,
        ipAddress: clientIp,
        userAgent: String(req.headers['user-agent'] || 'unknown').slice(0, 200),
        expiresAt,
      });

      res.clearCookie('vc_preauth_token', {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        partitioned: true,
        path: '/',
      });
      setAuthCookies(res, { accessToken, refreshToken });

      await writeAuditLog({
        actorIp: clientIp,
        action: 'LOGIN_2FA_SUCCESS',
        severity: 'INFO',
        status: 'SUCCESS',
        metadata: { username: admin.username },
      });

      res.json({
        authenticated: true,
        username: admin.username,
      });
    } catch (error) {
      console.error('Verify 2FA error:', error);
      res.status(500).json({ error: '2FA tekshiruvida xatolik yuz berdi.' });
    }
  });

  // 6. Refresh Token Rotation
  router.post('/auth/refresh', enforceIpWhitelist, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = normalizeClientIp(req);
    try {
      const refreshCookie = req.cookies?.vc_refresh_token as string | undefined;
      if (!refreshCookie) {
        res.status(401).json({ error: 'Refresh token mavjud emas.' });
        return;
      }

      const claims = await verifyRefreshToken(refreshCookie);
      if (!claims) {
        clearAuthCookies(res);
        res.status(401).json({ error: 'Yaroqsiz refresh token.' });
        return;
      }

      const tokenHash = sha256Hex(refreshCookie);
      const session = await getRefreshSessionByHash(tokenHash);
      if (!session) {
        clearAuthCookies(res);
        res.status(401).json({ error: 'Sessiya topilmadi.' });
        return;
      }

      if (session.revoked) {
        await revokeRefreshFamily(session.token_family);
        clearAuthCookies(res);
        await writeAuditLog({
          actorIp: clientIp,
          action: 'REFRESH_TOKEN_REUSE_DETECTED',
          severity: 'CRITICAL',
          status: 'DENIED',
          metadata: { family: session.token_family },
        });
        res.status(401).json({ error: "Xavfsizlik buzilishi aniqlandi: sessiya oilasi bloklandi." });
        return;
      }

      if (new Date(session.expires_at).getTime() <= Date.now()) {
        clearAuthCookies(res);
        res.status(401).json({ error: 'Sessiya muddati tugagan.' });
        return;
      }

      const admin = await getAdminAccount();
      if (!admin || admin.id !== session.admin_id) {
        clearAuthCookies(res);
        res.status(401).json({ error: 'Administrator topilmadi.' });
        return;
      }

      await revokeRefreshSessionById(session.id);

      const newSessionId = generateSessionUuid();
      const newRefreshJti = generateSessionUuid();
      const newAccessToken = await signAccessToken(admin.id, admin.username, newSessionId);
      const newRefreshToken = await signRefreshToken(admin.id, newRefreshJti, session.token_family);
      const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

      await createRefreshSession({
        id: newRefreshJti,
        adminId: admin.id,
        tokenHash: sha256Hex(newRefreshToken),
        tokenFamily: session.token_family,
        ipAddress: clientIp,
        userAgent: String(req.headers['user-agent'] || 'unknown').slice(0, 200),
        expiresAt,
      });

      setAuthCookies(res, { accessToken: newAccessToken, refreshToken: newRefreshToken });
      res.json({ refreshed: true, username: admin.username });
    } catch (error) {
      console.error('Refresh error:', error);
      res.status(500).json({ error: 'Tokenni yangilashda xatolik.' });
    }
  });

  // 7. Logout
  router.post('/auth/logout', async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = normalizeClientIp(req);
    try {
      const refreshCookie = req.cookies?.vc_refresh_token as string | undefined;
      if (refreshCookie) {
        const session = await getRefreshSessionByHash(sha256Hex(refreshCookie));
        if (session) {
          await revokeRefreshSessionById(session.id);
        }
      }
      clearAuthCookies(res);
      await writeAuditLog({
        actorIp: clientIp,
        action: 'ADMIN_LOGOUT',
        severity: 'INFO',
        status: 'SUCCESS',
      });
      res.json({ success: true });
    } catch (error) {
      console.error('Logout error:', error);
      clearAuthCookies(res);
      res.json({ success: true });
    }
  });

  // --- PROTECTED ROUTES BELOW ---

  // 8. List Projects + Masked Key Tiers
  router.get('/projects', enforceIpWhitelist, requireAdminAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const [projects, allKeys] = await Promise.all([listProjects(), getAllProjectKeys()]);
      const keysByProject = new Map<number, typeof allKeys>();
      for (const key of allKeys) {
        const arr = keysByProject.get(key.project_id) ?? [];
        arr.push(key);
        keysByProject.set(key.project_id, arr);
      }

      const payload = projects.map((p) => {
        const keys = keysByProject.get(p.id) ?? [];
        const ro = keys.find((k) => k.access_level === 'READ_ONLY');
        const adm = keys.find((k) => k.access_level === 'ADMIN_CONTROL');
        return {
          id: p.id,
          name: p.name,
          type: p.type,
          apiBaseUrl: p.api_base_url,
          status: p.status,
          lastLatencyMs: p.last_latency_ms,
          lastCheckedAt: p.last_checked_at,
          manifest: parseStoredManifest(p.manifest_json),
          createdAt: p.created_at,
          keys: {
            readOnly: ro
              ? { exists: true, isActive: ro.is_active, fingerprint: ro.key_fingerprint, revokedAt: ro.revoked_at }
              : { exists: false, isActive: false, fingerprint: null, revokedAt: null },
            adminControl: adm
              ? { exists: true, isActive: adm.is_active, fingerprint: adm.key_fingerprint, revokedAt: adm.revoked_at }
              : { exists: false, isActive: false, fingerprint: null, revokedAt: null },
          },
        };
      });

      res.json({ projects: payload });
    } catch (error) {
      console.error('List projects error:', error);
      res.status(500).json({ error: "Loyihalar ro'yxatini yuklashda xatolik." });
    }
  });

  // 8.5. Test Manifest & Live Connectivity before connecting a real project
  router.post(
    '/projects/test-manifest',
    enforceIpWhitelist,
    requireAdminAuth,
    sensitiveRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const clientIp = req.clientIp || normalizeClientIp(req);
      try {
        const rawUrl = String(req.body?.apiBaseUrl || '').trim();
        const apiKey = String(req.body?.apiKey || '').trim();
        const customManifestRaw = req.body?.customManifest;

        let validatedCustomManifest: ProjectManifest | null = null;
        if (customManifestRaw !== undefined && customManifestRaw !== null && customManifestRaw !== '') {
          let parsedInput: unknown = customManifestRaw;
          if (typeof customManifestRaw === 'string') {
            try {
              parsedInput = JSON.parse(customManifestRaw);
            } catch {
              res.status(400).json({ error: "Manifest JSON sintaksisi noto'g'ri." });
              return;
            }
          }
          const check = normalizeManifest(parsedInput);
          if (!check.valid || !check.manifest) {
            res.status(400).json({ error: check.error || "Manifest JSON noto'g'ri." });
            return;
          }
          validatedCustomManifest = check.manifest;
        }

        const urlCheck = validateExternalUrl(rawUrl);
        if (!urlCheck.valid || !urlCheck.normalized) {
          res.status(400).json({ error: urlCheck.reason || "API URL manzili noto'g'ri." });
          return;
        }
        if (!apiKey) {
          res.status(400).json({ error: 'Tashqi API tugunini tekshirish uchun kamida bitta API kalit kiriting.' });
          return;
        }

        const probe = await probeNodeStatusAndManifest({
          baseUrl: urlCheck.normalized,
          apiKey,
          accessLevel: 'READ_ONLY',
        });

        await writeAuditLog({
          actorIp: clientIp,
          action: 'MANIFEST_TESTED',
          severity: probe.ok ? 'INFO' : 'WARN',
          status: probe.ok ? 'SUCCESS' : 'ERROR',
          metadata: {
            baseUrl: urlCheck.normalized,
            httpStatus: probe.status,
            actionsCount: probe.manifest?.actions.length ?? validatedCustomManifest?.actions.length ?? 0,
          },
        });

        if (!probe.ok) {
          res.status(502).json({
            error: probe.error || 'Tashqi API tugunidan javob olinmadi.',
            latencyMs: probe.latencyMs,
          });
          return;
        }

        const finalManifest = probe.manifest ?? validatedCustomManifest;
        if (!finalManifest) {
          res.status(422).json({
            error:
              probe.manifestError ||
              "Tashqi tugun /status yoki /manifest javobida yaroqli 'actions' manifestini qaytarmadi.",
            latencyMs: probe.latencyMs,
          });
          return;
        }

        res.json({
          ok: true,
          latencyMs: probe.latencyMs,
          manifest: finalManifest,
          telemetryPreview: probe.telemetry,
        });
      } catch (error) {
        console.error('Test manifest error:', error);
        res.status(500).json({ error: 'Manifestni tekshirishda ichki xatolik.' });
      }
    }
  );

  // 9. Create New Real Project (Encrypts API Keys with AES-256-GCM)
  router.post('/projects', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const name = String(req.body?.name || '').trim().slice(0, 120);
      const type = String(req.body?.type || '').trim() as ProjectType;
      const rawUrl = String(req.body?.apiBaseUrl || '').trim();
      const readOnlyKey = String(req.body?.readOnlyKey || '').trim();
      const adminControlKey = String(req.body?.adminControlKey || '').trim();
      const rawManifest = req.body?.manifest;

      if (!name || name.length < 2) {
        res.status(400).json({ error: "Loyiha nomi kamida 2 belgidan iborat bo'lishi kerak." });
        return;
      }
      if (!['telegram_bot', 'web_app', 'website'].includes(type)) {
        res.status(400).json({ error: "Loyiha turi noto'g'ri." });
        return;
      }
      if (!readOnlyKey && !adminControlKey) {
        res.status(400).json({ error: 'Kamida bitta API kalit (READ_ONLY yoki ADMIN_CONTROL) kiritilishi shart.' });
        return;
      }

      const urlCheck = validateExternalUrl(rawUrl);
      if (!urlCheck.valid || !urlCheck.normalized) {
        res.status(400).json({ error: urlCheck.reason || "API URL manzili noto'g'ri." });
        return;
      }

      let validatedManifest: ProjectManifest | undefined;
      if (rawManifest !== undefined && rawManifest !== null && rawManifest !== '') {
        let parsedManifestInput: unknown = rawManifest;
        if (typeof rawManifest === 'string') {
          try {
            parsedManifestInput = JSON.parse(rawManifest);
          } catch {
            res.status(400).json({ error: "Kiritilgan manifest JSON formati noto'g'ri." });
            return;
          }
        }
        const mCheck = normalizeManifest(parsedManifestInput);
        if (!mCheck.valid || !mCheck.manifest) {
          res.status(400).json({ error: mCheck.error || "Manifest sxemasi noto'g'ri." });
          return;
        }
        validatedManifest = mCheck.manifest;
      }

      const probe = await probeNodeStatusAndManifest({
        baseUrl: urlCheck.normalized,
        apiKey: readOnlyKey || adminControlKey,
        accessLevel: readOnlyKey ? 'READ_ONLY' : 'ADMIN_CONTROL',
      });

      const finalManifest = validatedManifest ?? probe.manifest ?? undefined;

      const project = await createProjectRecord({
        name,
        type,
        apiBaseUrl: urlCheck.normalized,
        status: probe.ok ? 'online' : 'offline',
        latencyMs: probe.latencyMs,
        readOnlyKey: readOnlyKey || undefined,
        adminControlKey: adminControlKey || undefined,
        manifestJson: finalManifest ? JSON.stringify(finalManifest) : null,
      });

      await writeAuditLog({
        actorIp: clientIp,
        action: 'PROJECT_CREATED',
        targetProjectId: project.id,
        severity: 'INFO',
        status: 'SUCCESS',
        metadata: {
          name: project.name,
          type: project.type,
          apiBaseUrl: urlCheck.normalized,
          initialStatus: project.status,
          hasReadOnly: Boolean(readOnlyKey),
          hasAdminControl: Boolean(adminControlKey),
          manifestActions: finalManifest?.actions.length ?? 0,
        },
      });

      res.status(201).json({
        project: {
          id: project.id,
          name: project.name,
          type: project.type,
          apiBaseUrl: project.api_base_url,
          status: project.status,
          lastLatencyMs: project.last_latency_ms,
          lastCheckedAt: project.last_checked_at,
          manifest: finalManifest ?? null,
          createdAt: project.created_at,
        },
      });
    } catch (error) {
      console.error('Create project error:', error);
      res.status(500).json({ error: "Yangi loyihani qo'shishda xatolik." });
    }
  });

  // 9.5. Update Existing Real Project Metadata / URL / Manifest
  router.patch('/projects/:id', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const projectId = Number(req.params.id);
      const existing = await getProjectById(projectId);
      if (!existing) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }

      const name = String(req.body?.name ?? existing.name).trim().slice(0, 120);
      const type = String(req.body?.type ?? existing.type).trim() as ProjectType;
      const rawUrl = String(req.body?.apiBaseUrl ?? existing.api_base_url).trim();

      if (!name || name.length < 2) {
        res.status(400).json({ error: "Loyiha nomi kamida 2 belgidan iborat bo'lishi kerak." });
        return;
      }
      if (!['telegram_bot', 'web_app', 'website'].includes(type)) {
        res.status(400).json({ error: "Loyiha turi noto'g'ri." });
        return;
      }

      const urlCheck = validateExternalUrl(rawUrl);
      if (!urlCheck.valid || !urlCheck.normalized) {
        res.status(400).json({ error: urlCheck.reason || "API URL manzili noto'g'ri." });
        return;
      }

      let manifestJsonArg: string | null | undefined = undefined;
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'manifest')) {
        const rawManifest = req.body.manifest;
        if (rawManifest === null || rawManifest === '') {
          manifestJsonArg = null;
        } else {
          let parsedInput: unknown = rawManifest;
          if (typeof rawManifest === 'string') {
            try {
              parsedInput = JSON.parse(rawManifest);
            } catch {
              res.status(400).json({ error: "Manifest JSON formati noto'g'ri." });
              return;
            }
          }
          const mCheck = normalizeManifest(parsedInput);
          if (!mCheck.valid || !mCheck.manifest) {
            res.status(400).json({ error: mCheck.error || "Manifest sxemasi noto'g'ri." });
            return;
          }
          manifestJsonArg = JSON.stringify(mCheck.manifest);
        }
      }

      const updated = await updateProjectRecord(projectId, {
        name,
        type,
        apiBaseUrl: urlCheck.normalized,
        manifestJson: manifestJsonArg,
      });

      if (!updated) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }

      await writeAuditLog({
        actorIp: clientIp,
        action: 'PROJECT_UPDATED',
        targetProjectId: projectId,
        severity: 'INFO',
        status: 'SUCCESS',
        metadata: {
          name: updated.name,
          type: updated.type,
          apiBaseUrl: updated.api_base_url,
          manifestUpdated: manifestJsonArg !== undefined,
        },
      });

      res.json({
        project: {
          id: updated.id,
          name: updated.name,
          type: updated.type,
          apiBaseUrl: updated.api_base_url,
          status: updated.status,
          lastLatencyMs: updated.last_latency_ms,
          lastCheckedAt: updated.last_checked_at,
          manifest: parseStoredManifest(updated.manifest_json),
          createdAt: updated.created_at,
        },
      });
    } catch (error) {
      console.error('Update project error:', error);
      res.status(500).json({ error: 'Loyiha sozlamalarini yangilashda xatolik.' });
    }
  });

  // 10. Rotate / Update / Toggle Project API Key
  router.patch('/projects/:id/keys', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const projectId = Number(req.params.id);
      const project = await getProjectById(projectId);
      if (!project) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }

      const accessLevel = String(req.body?.accessLevel || '');
      if (accessLevel !== 'READ_ONLY' && accessLevel !== 'ADMIN_CONTROL') {
        res.status(400).json({ error: "Kalit darajasi READ_ONLY yoki ADMIN_CONTROL bo'lishi kerak." });
        return;
      }

      const newPlainKey = typeof req.body?.plainKey === 'string' ? req.body.plainKey.trim() : '';
      if (newPlainKey) {
        await upsertProjectKey({ projectId, accessLevel, plainKey: newPlainKey });
        await writeAuditLog({
          actorIp: clientIp,
          action: 'API_KEY_ROTATED',
          targetProjectId: projectId,
          severity: 'WARN',
          status: 'SUCCESS',
          metadata: { accessLevel },
        });
      } else if (typeof req.body?.isActive === 'boolean') {
        await setProjectKeyActive(projectId, accessLevel, req.body.isActive);
        await writeAuditLog({
          actorIp: clientIp,
          action: req.body.isActive ? 'API_KEY_ENABLED' : 'API_KEY_REVOKED',
          targetProjectId: projectId,
          severity: 'WARN',
          status: 'SUCCESS',
          metadata: { accessLevel },
        });
      } else {
        res.status(400).json({ error: "Yangi kalit yoki holat o'zgarishi yuborilmadi." });
        return;
      }

      res.json({ success: true });
    } catch (error) {
      console.error('Update key error:', error);
      res.status(500).json({ error: 'API kalitni yangilashda xatolik.' });
    }
  });

  // 11. Delete Project
  router.delete('/projects/:id', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const projectId = Number(req.params.id);
      const project = await getProjectById(projectId);
      if (!project) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }
      await deleteProjectRecord(projectId);
      await writeAuditLog({
        actorIp: clientIp,
        action: 'PROJECT_DELETED',
        targetProjectId: projectId,
        severity: 'WARN',
        status: 'SUCCESS',
        metadata: { name: project.name },
      });
      res.json({ success: true });
    } catch (error) {
      console.error('Delete project error:', error);
      res.status(500).json({ error: "Loyihani o'chirishda xatolik." });
    }
  });

  // 12. Proxy READ_ONLY Telemetry & Logs (Decrypts key in memory ONLY)
  router.get('/projects/:id/telemetry', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const securityState = await getSecurityState();
      const projectId = Number(req.params.id);
      const project = await getProjectById(projectId);
      if (!project) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }

      if (securityState.kill_switch_active) {
        await writeAuditLog({
          actorIp: clientIp,
          action: 'PROXY_BLOCKED_KILL_SWITCH',
          targetProjectId: projectId,
          severity: 'CRITICAL',
          status: 'DENIED',
        });
        res.status(503).json({
          error: 'Favqulodda Kill Switch faol: barcha tashqi API aloqalari uzilgan.',
          locked: true,
        });
        return;
      }

      const keys = await getProjectKeys(projectId);
      const activeReadKey =
        keys.find((k) => k.access_level === 'READ_ONLY' && k.is_active) ||
        keys.find((k) => k.access_level === 'ADMIN_CONTROL' && k.is_active);

      if (!activeReadKey) {
        await updateProjectStatus(projectId, 'locked', null);
        res.status(403).json({ error: "Ushbu loyiha uchun faol READ_ONLY API kalit topilmadi." });
        return;
      }

      const urlCheck = validateExternalUrl(project.api_base_url);
      if (!urlCheck.valid || !urlCheck.normalized) {
        res.status(400).json({ error: urlCheck.reason || "Loyiha API manzili xavfsizlik tekshiruvidan o'tmadi." });
        return;
      }

      const plainKey = decryptSecret({
        ciphertext: activeReadKey.encrypted_key,
        iv: activeReadKey.iv,
        authTag: activeReadKey.auth_tag,
      });

      const result = await probeNodeStatusAndManifest({
        baseUrl: urlCheck.normalized,
        apiKey: plainKey,
        accessLevel: activeReadKey.access_level,
      });

      const nextStatus = result.ok ? 'online' : 'offline';
      await updateProjectStatus(projectId, nextStatus, result.latencyMs);

      if (!result.ok || !result.telemetry) {
        await writeAuditLog({
          actorIp: clientIp,
          action: 'TELEMETRY_PROXY_FAILED',
          targetProjectId: projectId,
          severity: 'WARN',
          status: 'ERROR',
          metadata: { status: result.status },
        });
        res.status(502).json({
          error: result.error || 'Tashqi loyiha javob bermadi.',
          latencyMs: result.latencyMs,
          status: 'offline',
        });
        return;
      }

      let activeManifest = result.manifest;
      if (activeManifest) {
        await updateProjectManifest(projectId, JSON.stringify(activeManifest));
      } else {
        activeManifest = parseStoredManifest(project.manifest_json);
      }

      res.json({
        status: 'online',
        latencyMs: result.latencyMs,
        usedAccessLevel: activeReadKey.access_level,
        telemetry: result.telemetry,
        manifest: activeManifest,
      });
    } catch (error) {
      console.error('Telemetry proxy error:', error);
      res.status(500).json({ error: 'Telemetriya so\'rovini bajarishda xatolik.' });
    }
  });

  // 12.2. Proxy Background Job Status (GET /jobs/:jobId)
  router.get('/projects/:id/jobs/:jobId', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const securityState = await getSecurityState();
      const projectId = Number(req.params.id);
      const project = await getProjectById(projectId);
      if (!project) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }

      if (securityState.kill_switch_active) {
        res.status(503).json({
          error: 'Favqulodda Kill Switch faol: barcha tashqi API aloqalari uzilgan.',
          locked: true,
        });
        return;
      }

      const jobId = String(req.params.jobId || '').trim();
      if (!/^[a-zA-Z0-9._-]{1,100}$/.test(jobId)) {
        res.status(400).json({ error: "Noto'g'ri vazifa identifikatori (job_id)." });
        return;
      }

      const urlCheck = validateExternalUrl(project.api_base_url);
      if (!urlCheck.valid || !urlCheck.normalized) {
        res.status(400).json({ error: urlCheck.reason || "Loyiha API manzili xavfsizlik tekshiruvidan o'tmadi." });
        return;
      }

      const keys = await getProjectKeys(projectId);
      const activeReadKey =
        keys.find((k) => k.access_level === 'READ_ONLY' && k.is_active) ||
        keys.find((k) => k.access_level === 'ADMIN_CONTROL' && k.is_active);

      if (!activeReadKey) {
        res.status(403).json({ error: "Ushbu loyiha uchun faol READ_ONLY API kalit topilmadi." });
        return;
      }

      const plainKey = decryptSecret({
        ciphertext: activeReadKey.encrypted_key,
        iv: activeReadKey.iv,
        authTag: activeReadKey.auth_tag,
      });

      const result = await dispatchToProjectNode({
        baseUrl: urlCheck.normalized,
        path: `/jobs/${encodeURIComponent(jobId)}`,
        method: 'GET',
        apiKey: plainKey,
        accessLevel: activeReadKey.access_level,
      });

      if (!result.ok) {
        if (result.status === 404) {
          res.status(404).json({ error: String(result.data?.error || 'Vazifa topilmadi.') });
          return;
        }
        await writeAuditLog({
          actorIp: clientIp,
          action: 'JOB_POLL_FAILED',
          targetProjectId: projectId,
          severity: 'WARN',
          status: 'ERROR',
          metadata: { jobId, status: result.status },
        });
        res.status(502).json({
          error: String(result.data?.error || 'Vazifa holatini olishda xatolik.'),
          latencyMs: result.latencyMs,
        });
        return;
      }

      const payloadData =
        result.data && typeof result.data.data === 'object' && result.data.data !== null
          ? (result.data.data as Record<string, unknown>)
          : result.data;

      res.json({
        ok: true,
        latencyMs: result.latencyMs,
        job: {
          job_id: String(payloadData.job_id || jobId),
          status: String(payloadData.status || 'running'),
          ...payloadData,
        },
      });
    } catch (error) {
      console.error('Job status proxy error:', error);
      res.status(500).json({ error: 'Vazifa holatini tekshirishda ichki xatolik.' });
    }
  });

  // 12.5. Execute Dynamic Manifest Action (Enforces Scope, Endpoint Sanitization & SSRF Check)
  router.post('/projects/:id/execute', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const securityState = await getSecurityState();
      const projectId = Number(req.params.id);
      const project = await getProjectById(projectId);
      if (!project) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }

      if (securityState.kill_switch_active) {
        await writeAuditLog({
          actorIp: clientIp,
          action: 'CONTROL_BLOCKED_KILL_SWITCH',
          targetProjectId: projectId,
          severity: 'CRITICAL',
          status: 'DENIED',
        });
        res.status(503).json({
          error: 'Kill Switch faol: barcha boshqaruv va proksi amallari bloklangan.',
        });
        return;
      }

      const urlCheck = validateExternalUrl(project.api_base_url);
      if (!urlCheck.valid || !urlCheck.normalized) {
        res.status(400).json({ error: urlCheck.reason || "Loyiha URL manzili xavfsizlik tekshiruvidan o'tmadi." });
        return;
      }

      const actionId = String(req.body?.actionId || '').trim();
      if (!actionId) {
        res.status(400).json({ error: "Amal identifikatori (actionId) ko'rsatilmagan." });
        return;
      }

      const keys = await getProjectKeys(projectId);
      const activeReadKey = keys.find((k) => k.access_level === 'READ_ONLY' && k.is_active);
      const activeAdminKey = keys.find((k) => k.access_level === 'ADMIN_CONTROL' && k.is_active);

      let manifest = parseStoredManifest(project.manifest_json);
      if (!manifest) {
        const probeKey = activeReadKey || activeAdminKey;
        if (probeKey) {
          const plainProbeKey = decryptSecret({
            ciphertext: probeKey.encrypted_key,
            iv: probeKey.iv,
            authTag: probeKey.auth_tag,
          });
          const probe = await probeNodeStatusAndManifest({
            baseUrl: urlCheck.normalized,
            apiKey: plainProbeKey,
            accessLevel: probeKey.access_level,
          });
          if (probe.ok && probe.manifest) {
            manifest = probe.manifest;
            await updateProjectManifest(projectId, JSON.stringify(manifest));
          }
        }
      }

      if (!manifest) {
        res.status(422).json({ error: 'Ushbu loyiha uchun dinamik manifest topilmadi. Avval holatni yangilang.' });
        return;
      }

      const action = manifest.actions.find((a) => a.id === actionId);
      if (!action) {
        res.status(404).json({ error: "Manifest sxemasida bunday boshqaruv amali topilmadi." });
        return;
      }

      // Enforce API key tier strictly based on manifest scope
      const selectedKey =
        action.scope === 'ADMIN_CONTROL'
          ? activeAdminKey
          : activeReadKey || activeAdminKey;

      if (!selectedKey) {
        await writeAuditLog({
          actorIp: clientIp,
          action: 'DYNAMIC_ACTION_DENIED',
          targetProjectId: projectId,
          severity: 'WARN',
          status: 'DENIED',
          metadata: {
            actionId: action.id,
            requiredScope: action.scope,
            endpoint: action.endpoint,
          },
        });
        res.status(403).json({
          error:
            action.scope === 'ADMIN_CONTROL'
              ? "Ushbu amal ADMIN_CONTROL huquqini talab qiladi. Loyihada faol ADMIN_CONTROL kaliti mavjud emas (faqat READ_ONLY rejim)."
              : "Ushbu loyiha uchun faol READ_ONLY API kaliti topilmadi.",
        });
        return;
      }

      const endpointCheck = sanitizeManifestEndpoint(action.endpoint);
      if (!endpointCheck.valid || !endpointCheck.endpoint) {
        res.status(400).json({ error: endpointCheck.reason || "Manifest endpointi xavfsiz emas." });
        return;
      }

      const rawPayload = req.body?.payload;
      const payloadObj: Record<string, unknown> =
        rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
          ? (rawPayload as Record<string, unknown>)
          : {};

      if (action.type === 'form' && action.fields) {
        for (const field of action.fields) {
          if (field.required) {
            const val = payloadObj[field.name];
            if (val === undefined || val === null || (typeof val === 'string' && !val.trim())) {
              res.status(400).json({ error: `'${field.label}' maydonini to'ldirish majburiy.` });
              return;
            }
          }
        }
      }

      // Decrypt key strictly in RAM for this outbound call
      const plainKey = decryptSecret({
        ciphertext: selectedKey.encrypted_key,
        iv: selectedKey.iv,
        authTag: selectedKey.auth_tag,
      });

      const result = await dispatchToProjectNode({
        baseUrl: urlCheck.normalized,
        path: endpointCheck.endpoint,
        method: action.method,
        apiKey: plainKey,
        accessLevel: selectedKey.access_level,
        body: action.method === 'GET' ? undefined : payloadObj,
      });

      await updateProjectStatus(projectId, result.ok ? 'online' : 'offline', result.latencyMs);

      await writeAuditLog({
        actorIp: clientIp,
        action: result.ok ? 'DYNAMIC_ACTION_EXECUTED' : 'DYNAMIC_ACTION_ERROR',
        targetProjectId: projectId,
        severity: result.ok ? (action.scope === 'ADMIN_CONTROL' ? 'WARN' : 'INFO') : 'WARN',
        status: result.ok ? 'SUCCESS' : 'ERROR',
        metadata: {
          actionId: action.id,
          label: action.label,
          type: action.type,
          scope: action.scope,
          method: action.method,
          endpoint: endpointCheck.endpoint,
          httpStatus: result.status,
          latencyMs: result.latencyMs,
        },
      });

      if (!result.ok) {
        res.status(result.status >= 400 ? result.status : 502).json({
          error: String(result.data?.error || 'Dinamik amal bajarilmadi.'),
          latencyMs: result.latencyMs,
        });
        return;
      }

      res.json({
        success: true,
        latencyMs: result.latencyMs,
        actionId: action.id,
        scope: action.scope,
        method: action.method,
        endpoint: endpointCheck.endpoint,
        result: result.data,
      });
    } catch (error) {
      console.error('Dynamic execute error:', error);
      res.status(500).json({ error: 'Dinamik amalni bajarishda ichki xatolik.' });
    }
  });

  // 13. Proxy ADMIN_CONTROL Actions (Toggle, Broadcast, Settings)
  router.post('/projects/:id/control', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const securityState = await getSecurityState();
      const projectId = Number(req.params.id);
      const project = await getProjectById(projectId);
      if (!project) {
        res.status(404).json({ error: 'Loyiha topilmadi.' });
        return;
      }

      if (securityState.kill_switch_active) {
        await writeAuditLog({
          actorIp: clientIp,
          action: 'CONTROL_BLOCKED_KILL_SWITCH',
          targetProjectId: projectId,
          severity: 'CRITICAL',
          status: 'DENIED',
        });
        res.status(503).json({
          error: 'Kill Switch faol: boshqaruv buyruqlari bloklangan.',
        });
        return;
      }

      const keys = await getProjectKeys(projectId);
      const adminKey = keys.find((k) => k.access_level === 'ADMIN_CONTROL' && k.is_active);
      if (!adminKey) {
        await writeAuditLog({
          actorIp: clientIp,
          action: 'ADMIN_CONTROL_UNAUTHORIZED_TIER',
          targetProjectId: projectId,
          severity: 'WARN',
          status: 'DENIED',
        });
        res.status(403).json({
          error: "Ushbu loyihada faol ADMIN_CONTROL kaliti mavjud emas (faqat READ_ONLY ruxsat).",
        });
        return;
      }

      const command = String(req.body?.command || '');
      let path = '';
      let method: 'POST' | 'PATCH' = 'POST';
      let auditAction = 'ADMIN_CONTROL_COMMAND';

      if (command === 'toggle') {
        path = '/control/toggle';
        method = 'POST';
        auditAction = req.body?.running ? 'NODE_STARTED' : 'NODE_STOPPED';
      } else if (command === 'broadcast') {
        path = '/control/broadcast';
        method = 'POST';
        auditAction = 'MESSAGE_DISPATCHED';
      } else if (command === 'settings') {
        path = '/control/settings';
        method = 'PATCH';
        auditAction = 'NODE_SETTINGS_UPDATED';
      } else {
        res.status(400).json({ error: "Noma'lum boshqaruv buyrug'i." });
        return;
      }

      // Decrypt ADMIN_CONTROL key in RAM strictly for this request
      const plainAdminKey = decryptSecret({
        ciphertext: adminKey.encrypted_key,
        iv: adminKey.iv,
        authTag: adminKey.auth_tag,
      });

      const result = await dispatchToProjectNode({
        baseUrl: project.api_base_url,
        path,
        method,
        apiKey: plainAdminKey,
        accessLevel: 'ADMIN_CONTROL',
        body: req.body?.payload ?? {},
      });

      await writeAuditLog({
        actorIp: clientIp,
        action: auditAction,
        targetProjectId: projectId,
        severity: result.ok ? 'INFO' : 'WARN',
        status: result.ok ? 'SUCCESS' : 'ERROR',
        metadata: { command, httpStatus: result.status },
      });

      if (!result.ok) {
        res.status(result.status >= 400 ? result.status : 502).json({
          error: String(result.data?.error || 'Boshqaruv buyrug\'i bajarilmadi.'),
        });
        return;
      }

      res.json({
        success: true,
        latencyMs: result.latencyMs,
        result: result.data,
      });
    } catch (error) {
      console.error('Control proxy error:', error);
      res.status(500).json({ error: 'Boshqaruv buyrug\'ini yuborishda xatolik.' });
    }
  });

  // 14. Emergency Kill Switch: Immediate Global Lockdown
  router.post(
    '/security/kill-switch/activate',
    enforceIpWhitelist,
    requireAdminAuth,
    sensitiveRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const clientIp = req.clientIp || normalizeClientIp(req);
      try {
        const reason = String(req.body?.reason || 'Favqulodda xavfsizlik izolatsiyasi (Admin Kill Switch)').trim().slice(0, 200);
        await triggerKillSwitchInDb(reason);

        await writeAuditLog({
          actorIp: clientIp,
          action: 'KILL_SWITCH_TRIGGERED',
          severity: 'CRITICAL',
          status: 'SUCCESS',
          metadata: { reason },
        });

        res.json({
          success: true,
          killSwitchActive: true,
          reason,
        });
      } catch (error) {
        console.error('Kill switch activate error:', error);
        res.status(500).json({ error: 'Kill Switch mexanizmini ishga tushirishda xatolik.' });
      }
    }
  );

  // 15. Restore From Kill Switch (Requires Password + TOTP 2FA Verification)
  router.post(
    '/security/kill-switch/restore',
    enforceIpWhitelist,
    requireAdminAuth,
    sensitiveRateLimiter,
    async (req: AuthenticatedRequest, res: Response) => {
      const clientIp = req.clientIp || normalizeClientIp(req);
      try {
        const admin = await getAdminAccount();
        if (!admin) {
          res.status(401).json({ error: 'Admin hisobi topilmadi.' });
          return;
        }

        const password = String(req.body?.password || '');
        const totpCode = String(req.body?.totpCode || '').replace(/\s+/g, '');

        const passOk = await verifyPassword(password, admin.password_hash);
        if (!passOk) {
          await writeAuditLog({
            actorIp: clientIp,
            action: 'KILL_SWITCH_RESTORE_DENIED',
            severity: 'CRITICAL',
            status: 'DENIED',
            metadata: { reason: 'bad_password' },
          });
          res.status(401).json({ error: "Parol noto'g'ri." });
          return;
        }

        const totpSecret = decryptSecret({
          ciphertext: admin.totp_secret_encrypted,
          iv: admin.totp_iv,
          authTag: admin.totp_auth_tag,
        });
        const totpOk = await verifyTotp({ secret: totpSecret, token: totpCode });
        if (!totpOk.valid) {
          await writeAuditLog({
            actorIp: clientIp,
            action: 'KILL_SWITCH_RESTORE_DENIED',
            severity: 'CRITICAL',
            status: 'DENIED',
            metadata: { reason: 'bad_totp' },
          });
          res.status(401).json({ error: "2FA tasdiqlash kodi noto'g'ri." });
          return;
        }

        await restoreKillSwitchInDb();

        await writeAuditLog({
          actorIp: clientIp,
          action: 'KILL_SWITCH_RESTORED',
          severity: 'CRITICAL',
          status: 'SUCCESS',
        });

        res.json({
          success: true,
          killSwitchActive: false,
        });
      } catch (error) {
        console.error('Kill switch restore error:', error);
        res.status(500).json({ error: 'Aloqani tiklashda xatolik yuz berdi.' });
      }
    }
  );

  // 16. IP Whitelist Management
  router.get('/security/whitelist', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const [entries, state] = await Promise.all([listIpWhitelist(), getSecurityState()]);
      res.json({
        entries,
        whitelistEnforced: state.whitelist_enforced,
        currentIp: req.clientIp || normalizeClientIp(req),
      });
    } catch (error) {
      console.error('List whitelist error:', error);
      res.status(500).json({ error: "IP Whitelist ro'yxatini yuklashda xatolik." });
    }
  });

  router.post('/security/whitelist', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const ipOrCidr = String(req.body?.ipOrCidr || '').trim();
      const label = String(req.body?.label || 'Admin Qurilma').trim().slice(0, 80);

      if (!isValidIpOrCidr(ipOrCidr)) {
        res.status(400).json({ error: "Noto'g'ri IPv4/IPv6 manzil yoki CIDR formati (masalan 203.0.113.10 yoki 10.0.0.0/24)." });
        return;
      }

      const entry = await addIpWhitelistEntry(ipOrCidr, label);
      await writeAuditLog({
        actorIp: clientIp,
        action: 'IP_WHITELIST_ADDED',
        severity: 'WARN',
        status: 'SUCCESS',
        metadata: { ipOrCidr, label },
      });

      res.status(201).json({ entry });
    } catch (error) {
      console.error('Add whitelist error:', error);
      res.status(500).json({ error: "IP manzilni qo'shishda xatolik." });
    }
  });

  router.patch('/security/whitelist/enforce', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const enforced = Boolean(req.body?.enforced);
      if (enforced) {
        const entries = await listIpWhitelist();
        const active = entries.filter((e) => e.is_active);
        if (active.length === 0) {
          res.status(400).json({ error: "Himoyani yoqishdan oldin kamida bitta IP manzilni (masalan joriy IPingizni) qo'shing." });
          return;
        }
      }
      await setWhitelistEnforced(enforced);
      await writeAuditLog({
        actorIp: clientIp,
        action: enforced ? 'IP_WHITELIST_ENFORCED' : 'IP_WHITELIST_RELAXED',
        severity: 'CRITICAL',
        status: 'SUCCESS',
      });
      res.json({ success: true, whitelistEnforced: enforced });
    } catch (error) {
      console.error('Toggle whitelist enforce error:', error);
      res.status(500).json({ error: 'Whitelist rejimini o\'zgartirishda xatolik.' });
    }
  });

  router.delete('/security/whitelist/:id', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    const clientIp = req.clientIp || normalizeClientIp(req);
    try {
      const id = Number(req.params.id);
      await deleteIpWhitelistEntry(id);
      await writeAuditLog({
        actorIp: clientIp,
        action: 'IP_WHITELIST_REMOVED',
        severity: 'WARN',
        status: 'SUCCESS',
        metadata: { id },
      });
      res.json({ success: true });
    } catch (error) {
      console.error('Delete whitelist error:', error);
      res.status(500).json({ error: "IP manzilni o'chirishda xatolik." });
    }
  });

  // 17. Audit Logs
  router.get('/audit-logs', enforceIpWhitelist, requireAdminAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const severity = typeof req.query.severity === 'string' ? req.query.severity : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 100;
      const logs = await listAuditLogs({ severity, limit });
      res.json({ logs });
    } catch (error) {
      console.error('List audit logs error:', error);
      res.status(500).json({ error: 'Audit loglarni yuklashda xatolik.' });
    }
  });

  return router;
}
