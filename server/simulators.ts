import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import { getSimulatorManifest, type ManifestHttpMethod, type ProjectManifest } from './manifest.ts';

export interface SimLogEntry {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface SimBroadcastEntry {
  id: string;
  target: string;
  message: string;
  sentAt: string;
}

export interface SimJobEntry {
  job_id: string;
  status: 'running' | 'completed' | 'failed';
  action: string;
  message: string;
  progress: number;
  result?: Record<string, unknown>;
  startedAt: string;
  finishedAt?: string;
  completeAtMs: number;
}

export interface SimulatorNodeState {
  slug: string;
  displayName: string;
  kind: 'telegram_bot' | 'web_app' | 'website';
  running: boolean;
  maintenanceMode: boolean;
  rateLimitPerMin: number;
  transportMode: string;
  requestsToday: number;
  activeUsers: number;
  errorRatePct: number;
  bootTimeMs: number;
  keysRevoked: boolean;
  readOnlyKey: string;
  adminControlKey: string | null;
  manifest: ProjectManifest;
  extraStats: Record<string, string | number | boolean>;
  messagesSent: SimBroadcastEntry[];
  jobs: SimJobEntry[];
  logs: SimLogEntry[];
}

const simNodes = new Map<string, SimulatorNodeState>();

function resolveNodeJobs(node: SimulatorNodeState): void {
  const now = Date.now();
  for (const job of node.jobs) {
    if (job.status === 'running' && now >= job.completeAtMs) {
      job.status = 'completed';
      job.progress = 100;
      job.finishedAt = new Date().toISOString();
      job.message = 'Xabar tarqatish muvaffaqiyatli yakunlandi.';
    }
  }
}

function getActiveJobsSnapshot(node: SimulatorNodeState) {
  resolveNodeJobs(node);
  const cutoff = Date.now() - 2 * 60 * 1000;
  return node.jobs
    .filter((j) => j.status === 'running' || (j.finishedAt && new Date(j.finishedAt).getTime() > cutoff))
    .slice(0, 6)
    .map(({ completeAtMs: _ignored, ...rest }) => rest);
}

function initDefaultSimNodes(): void {
  if (simNodes.size > 0) return;

  const now = Date.now();
  simNodes.set('support-bot', {
    slug: 'support-bot',
    displayName: 'VisionCore Support Bot',
    kind: 'telegram_bot',
    running: true,
    maintenanceMode: false,
    rateLimitPerMin: 120,
    transportMode: 'webhook',
    requestsToday: 14820,
    activeUsers: 642,
    errorRatePct: 0.12,
    bootTimeMs: now - 1000 * 60 * 60 * 48,
    keysRevoked: false,
    readOnlyKey: 'vc_ro_support_bot_7a91c4e8f2',
    adminControlKey: 'vc_adm_support_bot_9e44b1d0c3',
    manifest: getSimulatorManifest('telegram_bot', 'support-bot'),
    extraStats: {
      usersTotal: 3420,
      channelsActive: 4,
      dbBackend: 'simulator-ram',
    },
    messagesSent: [
      {
        id: 'msg-1',
        target: '@visioncore_vip_channel',
        message: 'Tizim yangilanishi muvaffaqiyatli yakunlandi.',
        sentAt: new Date(now - 1000 * 60 * 52).toISOString(),
      },
    ],
    jobs: [],
    logs: [
      { id: 'l-1', timestamp: new Date(now - 1000 * 60 * 12).toISOString(), level: 'INFO', message: 'Webhook TLS handshake verified (api.telegram.org)' },
      { id: 'l-2', timestamp: new Date(now - 1000 * 60 * 5).toISOString(), level: 'INFO', message: 'Processed 42 support ticket callbacks in 38ms avg' },
      { id: 'l-3', timestamp: new Date(now - 1000 * 90).toISOString(), level: 'WARN', message: 'Flood control backoff triggered for chat_id=8841291' },
    ],
  });

  simNodes.set('orders-bot', {
    slug: 'orders-bot',
    displayName: 'VisionCore Orders Monitor',
    kind: 'telegram_bot',
    running: true,
    maintenanceMode: false,
    rateLimitPerMin: 90,
    transportMode: 'polling',
    requestsToday: 6340,
    activeUsers: 194,
    errorRatePct: 0.05,
    bootTimeMs: now - 1000 * 60 * 60 * 19,
    keysRevoked: false,
    readOnlyKey: 'vc_ro_orders_bot_3f82a19d41',
    adminControlKey: null,
    manifest: getSimulatorManifest('telegram_bot', 'orders-bot'),
    extraStats: {
      usersTotal: 1180,
      dbBackend: 'simulator-ram',
    },
    messagesSent: [],
    jobs: [],
    logs: [
      { id: 'lo-1', timestamp: new Date(now - 1000 * 60 * 18).toISOString(), level: 'INFO', message: 'Order #VC-9041 payment webhook confirmed' },
      { id: 'lo-2', timestamp: new Date(now - 1000 * 60 * 3).toISOString(), level: 'INFO', message: 'Long-polling heartbeat nominal (200 OK)' },
    ],
  });

  simNodes.set('corporate-web', {
    slug: 'corporate-web',
    displayName: 'VisionCore Corporate Portal',
    kind: 'website',
    running: true,
    maintenanceMode: false,
    rateLimitPerMin: 600,
    transportMode: 'edge-cache',
    requestsToday: 48290,
    activeUsers: 1280,
    errorRatePct: 0.08,
    bootTimeMs: now - 1000 * 60 * 60 * 112,
    keysRevoked: false,
    readOnlyKey: 'vc_ro_corp_web_5c20e7b188',
    adminControlKey: 'vc_adm_corp_web_8d11f4a620',
    manifest: getSimulatorManifest('website', 'corporate-web'),
    extraStats: {
      channelsActive: 4,
      dbBackend: 'edge-kv',
    },
    messagesSent: [],
    jobs: [],
    logs: [
      { id: 'lw-1', timestamp: new Date(now - 1000 * 60 * 24).toISOString(), level: 'INFO', message: 'Edge cache purge completed across 4 PoPs' },
      { id: 'lw-2', timestamp: new Date(now - 1000 * 60 * 4).toISOString(), level: 'INFO', message: 'SSL certificate auto-renewal verified (valid 84 days)' },
    ],
  });
}

initDefaultSimNodes();

export function registerCustomSimulatorNode(params: {
  slug: string;
  displayName: string;
  kind: 'telegram_bot' | 'web_app' | 'website';
  readOnlyKey?: string;
  adminControlKey?: string;
  manifest?: ProjectManifest;
}): void {
  simNodes.set(params.slug, {
    slug: params.slug,
    displayName: params.displayName,
    kind: params.kind,
    running: true,
    maintenanceMode: false,
    rateLimitPerMin: 120,
    transportMode: params.kind === 'telegram_bot' ? 'webhook' : 'edge-cache',
    requestsToday: 1,
    activeUsers: 1,
    errorRatePct: 0,
    bootTimeMs: Date.now(),
    keysRevoked: false,
    readOnlyKey: params.readOnlyKey || `vc_ro_${params.slug}`,
    adminControlKey: params.adminControlKey || null,
    manifest: params.manifest || getSimulatorManifest(params.kind, params.slug),
    extraStats: {
      dbBackend: 'simulator-ram',
    },
    messagesSent: [],
    jobs: [],
    logs: [
      {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        level: 'INFO',
        message: 'Simulyator tuguni VisionCore markaziy shlyuziga ulandi.',
      },
    ],
  });
}

export function setAllSimulatorsRevoked(revoked: boolean): void {
  for (const node of simNodes.values()) {
    node.keysRevoked = revoked;
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: revoked ? 'ERROR' : 'INFO',
      message: revoked
        ? 'KILL SWITCH: Markaziy panel barcha API kalitlarni bekor qildi va aloqani uzdi.'
        : 'Markaziy panel ruxsati bilan API kalitlar qayta faollashtirildi.',
    });
    node.logs = node.logs.slice(0, 30);
  }
}

export function syncSimulatorKey(slug: string, level: 'READ_ONLY' | 'ADMIN_CONTROL', keyValue: string): void {
  const node = simNodes.get(slug);
  if (!node) return;
  if (level === 'READ_ONLY') node.readOnlyKey = keyValue;
  if (level === 'ADMIN_CONTROL') node.adminControlKey = keyValue;
  node.keysRevoked = false;
}

function authorizeSimRequest(
  node: SimulatorNodeState,
  apiKey: string | undefined,
  requiredLevel: 'READ_ONLY' | 'ADMIN_CONTROL'
): { ok: true; usedLevel: 'READ_ONLY' | 'ADMIN_CONTROL' } | { ok: false; status: number; error: string } {
  if (node.keysRevoked) {
    return { ok: false, status: 401, error: 'Tugun kalitlari Kill Switch orqali bloklangan.' };
  }
  if (!apiKey) {
    return { ok: false, status: 401, error: 'X-API-Key sarlavhasi topilmadi.' };
  }
  if (node.adminControlKey && apiKey === node.adminControlKey) {
    return { ok: true, usedLevel: 'ADMIN_CONTROL' };
  }
  if (apiKey === node.readOnlyKey) {
    if (requiredLevel === 'ADMIN_CONTROL') {
      return { ok: false, status: 403, error: 'READ_ONLY kalit bilan boshqaruv amallarini bajarish taqiqlangan.' };
    }
    return { ok: true, usedLevel: 'READ_ONLY' };
  }
  return { ok: false, status: 401, error: "Noto'g'ri API kalit." };
}

export function createSimulatorRouter() {
  const router = express.Router();

  router.get('/:slug/status', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'READ_ONLY');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    node.requestsToday += 1;
    res.json({
      slug: node.slug,
      displayName: node.displayName,
      kind: node.kind,
      running: node.running,
      maintenanceMode: node.maintenanceMode,
      rateLimitPerMin: node.rateLimitPerMin,
      transportMode: node.transportMode,
      requestsToday: node.requestsToday,
      activeUsers: node.running ? node.activeUsers : 0,
      errorRatePct: node.errorRatePct,
      uptimeSeconds: Math.floor((Date.now() - node.bootTimeMs) / 1000),
      ...node.extraStats,
      manifest: node.manifest,
      activeJobs: getActiveJobsSnapshot(node),
      messagesSent: node.messagesSent.slice(0, 10),
      logs: node.logs.slice(0, 20),
    });
  });

  router.get('/:slug/jobs/:jobId', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'READ_ONLY');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    resolveNodeJobs(node);
    const job = node.jobs.find((j) => j.job_id === String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: 'Fon vazifasi topilmadi.' });
      return;
    }
    const { completeAtMs: _ignored, ...jobPublic } = job;
    res.json({ ok: true, data: jobPublic });
  });

  router.get('/:slug/manifest', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'READ_ONLY');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    res.json(node.manifest);
  });

  router.get('/:slug/analytics/summary', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'READ_ONLY');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    res.json({
      success: true,
      node: node.displayName,
      window: '24h',
      requestsToday: node.requestsToday,
      activeUsers: node.running ? node.activeUsers : 0,
      avgLatencyMs: node.kind === 'website' ? 24 : 39,
      errorRatePct: node.errorRatePct,
      transportMode: node.transportMode,
    });
  });

  router.post('/:slug/control/toggle', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'ADMIN_CONTROL');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const nextRunning =
      typeof req.body?.value === 'boolean'
        ? req.body.value
        : typeof req.body?.running === 'boolean'
        ? req.body.running
        : !node.running;
    node.running = nextRunning;
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: nextRunning ? 'INFO' : 'WARN',
      message: nextRunning ? 'Xizmat markaziy paneldan qayta ishga tushirildi.' : "Xizmat markaziy paneldan to'xtatildi.",
    });
    node.logs = node.logs.slice(0, 30);

    res.json({
      ok: true,
      success: true,
      running: node.running,
      message: node.running ? 'Xizmat faollashtirildi.' : "Xizmat to'xtatildi.",
    });
  });

  router.post('/:slug/control/broadcast', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'ADMIN_CONTROL');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    const target = String(req.body?.target || '').trim().slice(0, 120);
    const message = String(req.body?.message || '').trim().slice(0, 1000);
    if (!target || !message) {
      res.status(400).json({ error: 'Qabul qiluvchi va xabar matni kiritilishi shart.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const entry: SimBroadcastEntry = {
      id: crypto.randomUUID(),
      target,
      message,
      sentAt: nowIso,
    };
    node.messagesSent.unshift(entry);
    node.messagesSent = node.messagesSent.slice(0, 20);
    const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
    node.jobs.unshift({
      job_id: jobId,
      status: 'running',
      action: 'broadcast',
      message: `${target} manziliga tarqatma yuborilmoqda...`,
      progress: 35,
      result: { target, delivered: 148, failed: 0 },
      startedAt: nowIso,
      completeAtMs: Date.now() + 900,
    });
    node.jobs = node.jobs.slice(0, 20);
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: nowIso,
      level: 'INFO',
      message: `Xabar tarqatmasi boshlandi (${jobId}) -> ${target} (${message.slice(0, 48)}${message.length > 48 ? '...' : ''})`,
    });
    node.logs = node.logs.slice(0, 30);

    res.json({
      ok: true,
      success: true,
      message: `Tarqatma navbatga qo'yildi (${jobId}).`,
      data: { job_id: jobId, status: 'running' },
      entry,
    });
  });

  router.patch('/:slug/control/settings', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'ADMIN_CONTROL');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }

    if (typeof req.body?.maintenanceMode === 'boolean') {
      node.maintenanceMode = req.body.maintenanceMode;
    }
    if (typeof req.body?.rateLimitPerMin === 'number' && req.body.rateLimitPerMin >= 10 && req.body.rateLimitPerMin <= 10000) {
      node.rateLimitPerMin = Math.round(req.body.rateLimitPerMin);
    }
    if (typeof req.body?.transportMode === 'string' && req.body.transportMode.trim().length > 0) {
      node.transportMode = req.body.transportMode.trim().slice(0, 40);
    }

    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'INFO',
      message: `Konfiguratsiya yangilandi (maintenance=${node.maintenanceMode}, limit=${node.rateLimitPerMin}/daq, mode=${node.transportMode})`,
    });
    node.logs = node.logs.slice(0, 30);

    res.json({
      success: true,
      maintenanceMode: node.maintenanceMode,
      rateLimitPerMin: node.rateLimitPerMin,
      transportMode: node.transportMode,
    });
  });

  router.post('/:slug/control/restart-webhook', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'ADMIN_CONTROL');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'INFO',
      message: 'Telegram webhook TLS sessiyasi qayta ulandi (drop_pending_updates=false).',
    });
    node.logs = node.logs.slice(0, 30);
    res.json({ success: true, message: 'Webhook sessiyasi muvaffaqiyatli yangilandi.' });
  });

  router.post('/:slug/control/clear-cache', (req: Request, res: Response) => {
    const node = simNodes.get(String(req.params.slug));
    if (!node) {
      res.status(404).json({ error: 'Simulyator tuguni topilmadi.' });
      return;
    }
    const auth = authorizeSimRequest(node, req.header('x-api-key'), 'ADMIN_CONTROL');
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'INFO',
      message: 'Edge va ilova keshlari barcha PoP nuqtalarida tozalandi.',
    });
    node.logs = node.logs.slice(0, 30);
    res.json({ success: true, purgedPops: 4, message: 'Edge kesh tozalandi.' });
  });

  return router;
}

function invokeSimulatorInProcess(params: {
  slug: string;
  path: string;
  method: ManifestHttpMethod;
  apiKey: string;
  body?: unknown;
}): { ok: boolean; status: number; data: Record<string, unknown> } {
  const node = simNodes.get(params.slug);
  if (!node) {
    return { ok: false, status: 404, data: { error: 'Simulyator tuguni topilmadi.' } };
  }

  const cleanPath = params.path.split('?')[0];
  const bodyObj = (params.body && typeof params.body === 'object' ? params.body : {}) as Record<string, unknown>;

  if (params.method === 'GET' && cleanPath === '/status') {
    const auth = authorizeSimRequest(node, params.apiKey, 'READ_ONLY');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    node.requestsToday += 1;
    return {
      ok: true,
      status: 200,
      data: {
        slug: node.slug,
        displayName: node.displayName,
        kind: node.kind,
        running: node.running,
        maintenanceMode: node.maintenanceMode,
        rateLimitPerMin: node.rateLimitPerMin,
        transportMode: node.transportMode,
        requestsToday: node.requestsToday,
        activeUsers: node.running ? node.activeUsers : 0,
        errorRatePct: node.errorRatePct,
        uptimeSeconds: Math.floor((Date.now() - node.bootTimeMs) / 1000),
        ...node.extraStats,
        manifest: node.manifest,
        activeJobs: getActiveJobsSnapshot(node),
        messagesSent: node.messagesSent.slice(0, 10),
        logs: node.logs.slice(0, 20),
      },
    };
  }

  if (params.method === 'GET' && cleanPath.startsWith('/jobs/')) {
    const auth = authorizeSimRequest(node, params.apiKey, 'READ_ONLY');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    resolveNodeJobs(node);
    const jobId = decodeURIComponent(cleanPath.slice('/jobs/'.length));
    const job = node.jobs.find((j) => j.job_id === jobId);
    if (!job) {
      return { ok: false, status: 404, data: { error: 'Fon vazifasi topilmadi.' } };
    }
    const { completeAtMs: _ignored, ...jobPublic } = job;
    return { ok: true, status: 200, data: { ok: true, data: jobPublic } };
  }

  if (params.method === 'GET' && cleanPath === '/manifest') {
    const auth = authorizeSimRequest(node, params.apiKey, 'READ_ONLY');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    return { ok: true, status: 200, data: node.manifest as unknown as Record<string, unknown> };
  }

  if (params.method === 'GET' && cleanPath === '/analytics/summary') {
    const auth = authorizeSimRequest(node, params.apiKey, 'READ_ONLY');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    return {
      ok: true,
      status: 200,
      data: {
        success: true,
        node: node.displayName,
        window: '24h',
        requestsToday: node.requestsToday,
        activeUsers: node.running ? node.activeUsers : 0,
        avgLatencyMs: node.kind === 'website' ? 24 : 39,
        errorRatePct: node.errorRatePct,
        transportMode: node.transportMode,
      },
    };
  }

  if (params.method === 'POST' && params.path === '/control/toggle') {
    const auth = authorizeSimRequest(node, params.apiKey, 'ADMIN_CONTROL');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    const nextRunning =
      typeof bodyObj.value === 'boolean'
        ? bodyObj.value
        : typeof bodyObj.running === 'boolean'
        ? bodyObj.running
        : !node.running;
    node.running = nextRunning;
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: nextRunning ? 'INFO' : 'WARN',
      message: nextRunning ? 'Xizmat markaziy paneldan qayta ishga tushirildi.' : "Xizmat markaziy paneldan to'xtatildi.",
    });
    node.logs = node.logs.slice(0, 30);
    return {
      ok: true,
      status: 200,
      data: {
        ok: true,
        success: true,
        running: node.running,
        message: node.running ? 'Xizmat faollashtirildi.' : "Xizmat to'xtatildi.",
      },
    };
  }

  if (params.method === 'POST' && params.path === '/control/broadcast') {
    const auth = authorizeSimRequest(node, params.apiKey, 'ADMIN_CONTROL');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    const target = String(bodyObj.target || '').trim().slice(0, 120);
    const message = String(bodyObj.message || '').trim().slice(0, 1000);
    if (!target || !message) {
      return { ok: false, status: 400, data: { error: 'Qabul qiluvchi va xabar matni kiritilishi shart.' } };
    }
    const nowIso = new Date().toISOString();
    const entry: SimBroadcastEntry = {
      id: crypto.randomUUID(),
      target,
      message,
      sentAt: nowIso,
    };
    node.messagesSent.unshift(entry);
    node.messagesSent = node.messagesSent.slice(0, 20);
    const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
    node.jobs.unshift({
      job_id: jobId,
      status: 'running',
      action: 'broadcast',
      message: `${target} manziliga tarqatma yuborilmoqda...`,
      progress: 35,
      result: { target, delivered: 148, failed: 0 },
      startedAt: nowIso,
      completeAtMs: Date.now() + 900,
    });
    node.jobs = node.jobs.slice(0, 20);
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: nowIso,
      level: 'INFO',
      message: `Xabar tarqatmasi boshlandi (${jobId}) -> ${target} (${message.slice(0, 48)}${message.length > 48 ? '...' : ''})`,
    });
    node.logs = node.logs.slice(0, 30);
    return {
      ok: true,
      status: 200,
      data: {
        ok: true,
        success: true,
        message: `Tarqatma navbatga qo'yildi (${jobId}).`,
        data: { job_id: jobId, status: 'running' },
        entry,
      },
    };
  }

  if (params.method === 'PATCH' && params.path === '/control/settings') {
    const auth = authorizeSimRequest(node, params.apiKey, 'ADMIN_CONTROL');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    if (typeof bodyObj.maintenanceMode === 'boolean') {
      node.maintenanceMode = bodyObj.maintenanceMode;
    }
    if (typeof bodyObj.rateLimitPerMin === 'number' && bodyObj.rateLimitPerMin >= 10 && bodyObj.rateLimitPerMin <= 10000) {
      node.rateLimitPerMin = Math.round(bodyObj.rateLimitPerMin);
    }
    if (typeof bodyObj.transportMode === 'string' && bodyObj.transportMode.trim().length > 0) {
      node.transportMode = bodyObj.transportMode.trim().slice(0, 40);
    }
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'INFO',
      message: `Konfiguratsiya yangilandi (maintenance=${node.maintenanceMode}, limit=${node.rateLimitPerMin}/daq, mode=${node.transportMode})`,
    });
    node.logs = node.logs.slice(0, 30);
    return {
      ok: true,
      status: 200,
      data: {
        success: true,
        maintenanceMode: node.maintenanceMode,
        rateLimitPerMin: node.rateLimitPerMin,
        transportMode: node.transportMode,
      },
    };
  }

  if (params.method === 'POST' && cleanPath === '/control/restart-webhook') {
    const auth = authorizeSimRequest(node, params.apiKey, 'ADMIN_CONTROL');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'INFO',
      message: 'Telegram webhook TLS sessiyasi qayta ulandi (drop_pending_updates=false).',
    });
    node.logs = node.logs.slice(0, 30);
    return { ok: true, status: 200, data: { success: true, message: 'Webhook sessiyasi muvaffaqiyatli yangilandi.' } };
  }

  if (params.method === 'POST' && cleanPath === '/control/clear-cache') {
    const auth = authorizeSimRequest(node, params.apiKey, 'ADMIN_CONTROL');
    if (!auth.ok) return { ok: false, status: auth.status, data: { error: auth.error } };
    node.logs.unshift({
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level: 'INFO',
      message: 'Edge va ilova keshlari barcha PoP nuqtalarida tozalandi.',
    });
    node.logs = node.logs.slice(0, 30);
    return { ok: true, status: 200, data: { success: true, purgedPops: 4, message: 'Edge kesh tozalandi.' } };
  }

  return { ok: false, status: 404, data: { error: 'Simulyator marshruti topilmadi.' } };
}

export async function dispatchToProjectNode(params: {
  baseUrl: string;
  isSimulator: boolean;
  path: string;
  method: ManifestHttpMethod;
  apiKey: string;
  accessLevel: 'READ_ONLY' | 'ADMIN_CONTROL';
  body?: unknown;
  localPort: number;
}): Promise<{ ok: boolean; status: number; latencyMs: number; data: Record<string, unknown> }> {
  const started = Date.now();

  if (params.isSimulator && params.baseUrl.startsWith('/sim/')) {
    const slug = params.baseUrl.slice('/sim/'.length).replace(/\/+$/, '');
    const res = invokeSimulatorInProcess({
      slug,
      path: params.path,
      method: params.method,
      apiKey: params.apiKey,
      body: params.body,
    });
    return { ...res, latencyMs: Math.max(1, Date.now() - started) };
  }

  const targetUrl = `${params.baseUrl}${params.path}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const hasBody = params.method !== 'GET' && params.body !== undefined;
    const response = await fetch(targetUrl, {
      method: params.method,
      headers: {
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        'X-API-Key': params.apiKey,
        'X-VisionCore-Access-Level': params.accessLevel,
      },
      body: hasBody ? JSON.stringify(params.body) : undefined,
      signal: controller.signal,
    });
    const latencyMs = Math.max(1, Date.now() - started);
    let data: Record<string, unknown> = {};
    try {
      data = (await response.json()) as Record<string, unknown>;
    } catch {
      data = { rawStatus: response.status };
    }
    return { ok: response.ok, status: response.status, latencyMs, data };
  } catch (error) {
    const latencyMs = Math.max(1, Date.now() - started);
    const msg = error instanceof Error && error.name === 'AbortError'
      ? "Tashqi API so'rovi vaqti tugadi (6s timeout)."
      : "Tashqi API tuguniga ulanib bo'lmadi.";
    return { ok: false, status: 502, latencyMs, data: { error: msg } };
  } finally {
    clearTimeout(timeout);
  }
}
