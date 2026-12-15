import type {
  AuditLogItem,
  AuthStatusResponse,
  BackgroundJobInfo,
  IpWhitelistEntry,
  KeyAccessLevel,
  ManifestHttpMethod,
  ProjectItem,
  ProjectManifest,
  ProjectTelemetry,
  ProjectType,
} from '../types';

export class ApiError extends Error {
  status: number;
  code?: string;
  locked?: boolean;

  constructor(message: string, status: number, code?: string, locked?: boolean) {
    super(message);
    this.status = status;
    this.code = code;
    this.locked = locked;
  }
}

let refreshInFlight: Promise<boolean> | null = null;

async function attemptTokenRefresh(): Promise<boolean> {
  if (!refreshInFlight) {
    refreshInFlight = fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }
  return refreshInFlight;
}

async function requestJson<T>(url: string, init: RequestInit = {}, retryOnAuth = true): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (res.status === 401 && retryOnAuth && !url.startsWith('/api/auth/')) {
    const refreshed = await attemptTokenRefresh();
    if (refreshed) {
      return requestJson<T>(url, init, false);
    }
  }

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }

  if (!res.ok) {
    throw new ApiError(
      String(data.error || `Server xatoligi (${res.status})`),
      res.status,
      typeof data.code === 'string' ? data.code : undefined,
      Boolean(data.locked)
    );
  }

  return data as T;
}

export const api = {
  getAuthStatus: () => requestJson<AuthStatusResponse>('/api/auth/status', { method: 'GET' }, false),

  initSetup: (username: string) =>
    requestJson<{ qrDataUrl: string; manualSecret: string; otpauthUri: string }>(
      '/api/auth/setup/init',
      { method: 'POST', body: JSON.stringify({ username }) },
      false
    ),

  completeSetup: (payload: {
    username: string;
    password: string;
    totpCode: string;
    whitelistCurrentIp: boolean;
  }) =>
    requestJson<{ success: boolean; username: string }>(
      '/api/auth/setup/complete',
      { method: 'POST', body: JSON.stringify(payload) },
      false
    ),

  login: (username: string, password: string) =>
    requestJson<{ requires2fa: boolean; username: string }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ username, password }) },
      false
    ),

  verify2fa: (totpCode: string) =>
    requestJson<{ authenticated: boolean; username: string }>(
      '/api/auth/verify-2fa',
      { method: 'POST', body: JSON.stringify({ totpCode }) },
      false
    ),

  logout: () => requestJson<{ success: boolean }>('/api/auth/logout', { method: 'POST' }, false),

  listProjects: () => requestJson<{ projects: ProjectItem[] }>('/api/projects'),

  testManifest: (payload: {
    type: ProjectType;
    apiBaseUrl: string;
    apiKey?: string;
    customManifest?: string | ProjectManifest;
  }) =>
    requestJson<{
      ok: boolean;
      latencyMs: number;
      manifest: ProjectManifest;
      telemetryPreview?: Record<string, unknown>;
    }>('/api/projects/test-manifest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createProject: (payload: {
    name: string;
    type: ProjectType;
    apiBaseUrl: string;
    readOnlyKey?: string;
    adminControlKey?: string;
    manifest?: string | ProjectManifest;
  }) => requestJson<{ project: ProjectItem }>('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),

  updateProject: (
    projectId: number,
    payload: {
      name: string;
      type: ProjectType;
      apiBaseUrl: string;
      manifest?: string | ProjectManifest | null;
    }
  ) =>
    requestJson<{ project: ProjectItem }>(`/api/projects/${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  updateProjectKey: (
    projectId: number,
    payload: { accessLevel: KeyAccessLevel; plainKey?: string; isActive?: boolean }
  ) =>
    requestJson<{ success: boolean }>(`/api/projects/${projectId}/keys`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteProject: (projectId: number) =>
    requestJson<{ success: boolean }>(`/api/projects/${projectId}`, { method: 'DELETE' }),

  getProjectTelemetry: (projectId: number) =>
    requestJson<{
      status: 'online' | 'offline';
      latencyMs: number;
      usedAccessLevel: KeyAccessLevel;
      telemetry: ProjectTelemetry;
      manifest: ProjectManifest | null;
    }>(`/api/projects/${projectId}/telemetry`),

  getProjectJobStatus: (projectId: number, jobId: string) =>
    requestJson<{
      ok: boolean;
      latencyMs: number;
      job: BackgroundJobInfo;
    }>(`/api/projects/${projectId}/jobs/${encodeURIComponent(jobId)}`),

  executeManifestAction: (
    projectId: number,
    actionId: string,
    payload: Record<string, unknown> = {}
  ) =>
    requestJson<{
      success: boolean;
      latencyMs: number;
      actionId: string;
      scope: KeyAccessLevel;
      method: ManifestHttpMethod;
      endpoint: string;
      result: Record<string, unknown>;
    }>(`/api/projects/${projectId}/execute`, {
      method: 'POST',
      body: JSON.stringify({ actionId, payload }),
    }),

  sendControlCommand: (
    projectId: number,
    command: 'toggle' | 'broadcast' | 'settings',
    payload: Record<string, unknown>
  ) =>
    requestJson<{ success: boolean; latencyMs: number; result: Record<string, unknown> }>(
      `/api/projects/${projectId}/control`,
      {
        method: 'POST',
        body: JSON.stringify({
          command,
          running: payload.running,
          payload,
        }),
      }
    ),

  activateKillSwitch: (reason: string) =>
    requestJson<{ success: boolean; killSwitchActive: boolean; reason: string }>(
      '/api/security/kill-switch/activate',
      { method: 'POST', body: JSON.stringify({ reason }) }
    ),

  restoreKillSwitch: (password: string, totpCode: string) =>
    requestJson<{ success: boolean; killSwitchActive: boolean }>(
      '/api/security/kill-switch/restore',
      { method: 'POST', body: JSON.stringify({ password, totpCode }) }
    ),

  getWhitelist: () =>
    requestJson<{ entries: IpWhitelistEntry[]; whitelistEnforced: boolean; currentIp: string }>(
      '/api/security/whitelist'
    ),

  addWhitelistEntry: (ipOrCidr: string, label: string) =>
    requestJson<{ entry: IpWhitelistEntry }>('/api/security/whitelist', {
      method: 'POST',
      body: JSON.stringify({ ipOrCidr, label }),
    }),

  toggleWhitelistEnforce: (enforced: boolean) =>
    requestJson<{ success: boolean; whitelistEnforced: boolean }>('/api/security/whitelist/enforce', {
      method: 'PATCH',
      body: JSON.stringify({ enforced }),
    }),

  deleteWhitelistEntry: (id: number) =>
    requestJson<{ success: boolean }>(`/api/security/whitelist/${id}`, { method: 'DELETE' }),

  listAuditLogs: (severity?: string, limit = 120) => {
    const params = new URLSearchParams();
    if (severity && severity !== 'ALL') params.set('severity', severity);
    params.set('limit', String(limit));
    return requestJson<{ logs: AuditLogItem[] }>(`/api/audit-logs?${params.toString()}`);
  },
};
