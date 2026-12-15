import { type ManifestHttpMethod } from './manifest.ts';
import { sanitizeManifestEndpoint, validateExternalUrl } from './security.ts';

export interface ProxyDispatchParams {
  baseUrl: string;
  path: string;
  method: ManifestHttpMethod;
  apiKey: string;
  accessLevel: 'READ_ONLY' | 'ADMIN_CONTROL';
  body?: unknown;
  timeoutMs?: number;
}

export interface ProxyDispatchResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  data: Record<string, unknown>;
}

export async function dispatchToProjectNode(params: ProxyDispatchParams): Promise<ProxyDispatchResult> {
  const started = Date.now();

  const urlCheck = validateExternalUrl(params.baseUrl);
  if (!urlCheck.valid || !urlCheck.normalized) {
    return {
      ok: false,
      status: 400,
      latencyMs: Math.max(1, Date.now() - started),
      data: { error: urlCheck.reason || "Loyiha URL manzili xavfsizlik tekshiruvidan o'tmadi." },
    };
  }

  const endpointCheck = sanitizeManifestEndpoint(params.path);
  if (!endpointCheck.valid || !endpointCheck.endpoint) {
    return {
      ok: false,
      status: 400,
      latencyMs: Math.max(1, Date.now() - started),
      data: { error: endpointCheck.reason || "Endpoint formati noto'g'ri." },
    };
  }

  const targetUrl = `${urlCheck.normalized}${endpointCheck.endpoint}`;
  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 8000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const hasBody = params.method !== 'GET' && params.body !== undefined;
    const response = await fetch(targetUrl, {
      method: params.method,
      headers: {
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        'X-API-Key': params.apiKey,
        'X-VisionCore-Access-Level': params.accessLevel,
      },
      body: hasBody ? JSON.stringify(params.body) : undefined,
      signal: controller.signal,
    });

    const latencyMs = Math.max(1, Date.now() - started);
    const rawText = await response.text();
    let data: Record<string, unknown> = {};

    if (rawText.trim()) {
      try {
        const parsed = JSON.parse(rawText) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        } else {
          data = { data: parsed };
        }
      } catch {
        data = response.ok
          ? { message: rawText.slice(0, 500) }
          : { error: `Tashqi tugun HTTP ${response.status} qaytardi`, rawBody: rawText.slice(0, 300) };
      }
    } else if (!response.ok) {
      data = { error: `Tashqi tugun HTTP ${response.status} xatolik qaytardi.` };
    }

    return { ok: response.ok, status: response.status, latencyMs, data };
  } catch (error) {
    const latencyMs = Math.max(1, Date.now() - started);
    const msg =
      error instanceof Error && error.name === 'AbortError'
        ? `Tashqi API so'rovi vaqti tugadi (${Math.round(timeoutMs / 1000)}s timeout).`
        : "Tashqi API tuguniga ulanib bo'lmadi (DNS/tarmoq xatosi yoki server o'chiq).";
    return { ok: false, status: 502, latencyMs, data: { error: msg } };
  } finally {
    clearTimeout(timeout);
  }
}
