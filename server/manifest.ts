import { sanitizeManifestEndpoint } from './security.ts';

export type ManifestActionType = 'button' | 'toggle' | 'form';
export type ManifestHttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type ManifestScope = 'READ_ONLY' | 'ADMIN_CONTROL';
export type ManifestFieldType = 'text' | 'textarea' | 'number' | 'select' | 'boolean';

export interface ManifestFieldOption {
  label: string;
  value: string;
}

export interface ManifestField {
  name: string;
  label: string;
  type: ManifestFieldType;
  required?: boolean;
  placeholder?: string;
  defaultValue?: string | number | boolean;
  min?: number;
  max?: number;
  options?: ManifestFieldOption[];
}

export interface ManifestAction {
  id: string;
  type: ManifestActionType;
  label: string;
  description?: string;
  endpoint: string;
  method: ManifestHttpMethod;
  scope: ManifestScope;
  stateKey?: string;
  currentValue?: boolean;
  confirmText?: string;
  variant?: 'default' | 'primary' | 'danger';
  fields?: ManifestField[];
}

export interface ProjectManifest {
  version: string;
  actions: ManifestAction[];
}

const VALID_ACTION_TYPES = new Set<ManifestActionType>(['button', 'toggle', 'form']);
const VALID_METHODS = new Set<ManifestHttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const VALID_SCOPES = new Set<ManifestScope>(['READ_ONLY', 'ADMIN_CONTROL']);
const VALID_FIELD_TYPES = new Set<ManifestFieldType>(['text', 'textarea', 'number', 'select', 'boolean']);

function normalizeFields(rawFields: unknown): ManifestField[] | undefined {
  if (!Array.isArray(rawFields) || rawFields.length === 0) return undefined;
  const fields: ManifestField[] = [];
  const seenNames = new Set<string>();

  for (const item of rawFields.slice(0, 12)) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const name = String(f.name || '').trim().slice(0, 60);
    const label = String(f.label || name).trim().slice(0, 120);
    const type = String(f.type || 'text').trim() as ManifestFieldType;

    if (!name || !/^[a-zA-Z0-9_.-]+$/.test(name) || seenNames.has(name)) continue;
    if (!VALID_FIELD_TYPES.has(type)) continue;
    seenNames.add(name);

    const field: ManifestField = {
      name,
      label: label || name,
      type,
      required: Boolean(f.required),
    };

    if (typeof f.placeholder === 'string' && f.placeholder.trim()) {
      field.placeholder = f.placeholder.trim().slice(0, 160);
    }

    if (
      typeof f.defaultValue === 'string' ||
      typeof f.defaultValue === 'number' ||
      typeof f.defaultValue === 'boolean'
    ) {
      field.defaultValue = f.defaultValue;
    }

    if (typeof f.min === 'number' && Number.isFinite(f.min)) field.min = f.min;
    if (typeof f.max === 'number' && Number.isFinite(f.max)) field.max = f.max;

    if (type === 'select' && Array.isArray(f.options)) {
      const opts: ManifestFieldOption[] = [];
      for (const opt of f.options.slice(0, 20)) {
        if (typeof opt === 'string' && opt.trim()) {
          opts.push({ label: opt.trim().slice(0, 80), value: opt.trim().slice(0, 80) });
        } else if (opt && typeof opt === 'object') {
          const o = opt as Record<string, unknown>;
          const val = String(o.value ?? '').trim().slice(0, 80);
          const lbl = String(o.label ?? val).trim().slice(0, 80);
          if (val) opts.push({ label: lbl || val, value: val });
        }
      }
      if (opts.length > 0) field.options = opts;
    }

    fields.push(field);
  }

  return fields.length > 0 ? fields : undefined;
}

export function normalizeManifest(raw: unknown): {
  valid: boolean;
  manifest?: ProjectManifest;
  error?: string;
} {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, error: "Manifest JSON obyekti bo'lishi kerak." };
  }

  const obj = raw as Record<string, unknown>;
  const rawActions = obj.actions;
  if (!Array.isArray(rawActions)) {
    return { valid: false, error: "Manifest ichida 'actions' massivi bo'lishi shart." };
  }

  const actions: ManifestAction[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < Math.min(rawActions.length, 32); i++) {
    const item = rawActions[i];
    if (!item || typeof item !== 'object') continue;
    const a = item as Record<string, unknown>;

    const type = String(a.type || '').trim() as ManifestActionType;
    if (!VALID_ACTION_TYPES.has(type)) {
      return { valid: false, error: `Action #${i + 1} turi noto'g'ri (button, toggle yoki form bo'lishi kerak).` };
    }

    const label = String(a.label || '').trim().slice(0, 120);
    if (!label) {
      return { valid: false, error: `Action #${i + 1} uchun label ko'rsatilmagan.` };
    }

    const endpointCheck = sanitizeManifestEndpoint(String(a.endpoint || ''));
    if (!endpointCheck.valid || !endpointCheck.endpoint) {
      return { valid: false, error: `Action '${label}' endpointi xavfsiz emas: ${endpointCheck.reason}` };
    }

    const rawScope = String(a.scope || 'ADMIN_CONTROL').trim().toUpperCase() as ManifestScope;
    if (!VALID_SCOPES.has(rawScope)) {
      return { valid: false, error: `Action '${label}' scope noto'g'ri (READ_ONLY yoki ADMIN_CONTROL).` };
    }

    const defaultMethod: ManifestHttpMethod = rawScope === 'READ_ONLY' ? 'GET' : 'POST';
    const rawMethod = String(a.method || defaultMethod).trim().toUpperCase() as ManifestHttpMethod;
    if (!VALID_METHODS.has(rawMethod)) {
      return { valid: false, error: `Action '${label}' HTTP metodi noto'g'ri.` };
    }

    const idBase = String(a.id || `${type}_${i + 1}`)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '_')
      .slice(0, 60);
    const id = idBase && !seenIds.has(idBase) ? idBase : `${type}_${i + 1}`;
    seenIds.add(id);

    const action: ManifestAction = {
      id,
      type,
      label,
      endpoint: endpointCheck.endpoint,
      method: rawMethod,
      scope: rawScope,
    };

    if (typeof a.description === 'string' && a.description.trim()) {
      action.description = a.description.trim().slice(0, 240);
    }
    if (typeof a.stateKey === 'string' && /^[a-zA-Z0-9_.-]{1,60}$/.test(a.stateKey.trim())) {
      action.stateKey = a.stateKey.trim();
    }
    if (typeof a.currentValue === 'boolean') {
      action.currentValue = a.currentValue;
    }
    if (typeof a.confirmText === 'string' && a.confirmText.trim()) {
      action.confirmText = a.confirmText.trim().slice(0, 180);
    }
    if (a.variant === 'default' || a.variant === 'primary' || a.variant === 'danger') {
      action.variant = a.variant;
    }

    if (type === 'form') {
      action.fields = normalizeFields(a.fields) ?? [];
    }

    actions.push(action);
  }

  return {
    valid: true,
    manifest: {
      version: typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim().slice(0, 24) : '1.0',
      actions,
    },
  };
}

export function parseStoredManifest(rawJson: string | null | undefined): ProjectManifest | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    const checked = normalizeManifest(parsed);
    return checked.valid && checked.manifest ? checked.manifest : null;
  } catch {
    return null;
  }
}

export function getSimulatorManifest(
  kind: 'telegram_bot' | 'web_app' | 'website',
  slug?: string
): ProjectManifest {
  if (slug === 'orders-bot') {
    return {
      version: '1.0',
      actions: [
        {
          id: 'orders_analytics',
          type: 'button',
          label: 'Buyurtma statistikasini olish',
          description: "So'nggi 24 soatdagi to'lovlar va webhook natijalarini yuklash",
          endpoint: '/analytics/summary',
          method: 'GET',
          scope: 'READ_ONLY',
          variant: 'default',
        },
        {
          id: 'service_running_toggle',
          type: 'toggle',
          label: 'Buyurtma monitorini yoqish / to‘xtatish',
          description: 'Polling jarayonini boshqarish (ADMIN_CONTROL talab qiladi)',
          endpoint: '/control/toggle',
          method: 'POST',
          scope: 'ADMIN_CONTROL',
          stateKey: 'running',
        },
        {
          id: 'orders_settings',
          type: 'form',
          label: 'Polling va limit sozlamalari',
          description: 'So‘rov tezligi va texnik xizmat rejimini o‘zgartirish',
          endpoint: '/control/settings',
          method: 'PATCH',
          scope: 'ADMIN_CONTROL',
          fields: [
            {
              name: 'maintenanceMode',
              label: 'Texnik xizmat rejimi',
              type: 'boolean',
              defaultValue: false,
            },
            {
              name: 'rateLimitPerMin',
              label: 'Rate Limit (so‘rov/daq)',
              type: 'number',
              required: true,
              min: 10,
              max: 5000,
              defaultValue: 90,
            },
          ],
        },
      ],
    };
  }

  if (kind === 'website' || kind === 'web_app') {
    return {
      version: '1.0',
      actions: [
        {
          id: 'traffic_summary',
          type: 'button',
          label: 'Trafik va kesh tahlili',
          description: 'PoP tugunlar bo‘yicha jonli statistika va xatolik hisoboti',
          endpoint: '/analytics/summary',
          method: 'GET',
          scope: 'READ_ONLY',
          variant: 'default',
        },
        {
          id: 'portal_power_toggle',
          type: 'toggle',
          label: 'Veb-tugun faolligi',
          description: 'Sayt/ilova shlyuzini yoqish yoki vaqtincha to‘xtatish',
          endpoint: '/control/toggle',
          method: 'POST',
          scope: 'ADMIN_CONTROL',
          stateKey: 'running',
        },
        {
          id: 'purge_edge_cache',
          type: 'button',
          label: 'Edge keshni tozalash',
          description: 'Barcha CDN va ilova keshlarini zudlik bilan yangilash',
          endpoint: '/control/clear-cache',
          method: 'POST',
          scope: 'ADMIN_CONTROL',
          confirmText: 'Barcha Edge PoP keshlari tozalansinmi?',
          variant: 'danger',
        },
        {
          id: 'web_config_form',
          type: 'form',
          label: 'Shlyuz konfiguratsiyasi',
          description: 'Rate Limit va transport rejimini sozlash',
          endpoint: '/control/settings',
          method: 'PATCH',
          scope: 'ADMIN_CONTROL',
          fields: [
            {
              name: 'maintenanceMode',
              label: 'Texnik xizmat sahifasini yoqish',
              type: 'boolean',
              defaultValue: false,
            },
            {
              name: 'rateLimitPerMin',
              label: 'Rate Limit (so‘rov/daq)',
              type: 'number',
              required: true,
              min: 10,
              max: 10000,
              defaultValue: 600,
            },
            {
              name: 'transportMode',
              label: 'Transport rejimi',
              type: 'select',
              required: true,
              defaultValue: 'edge-cache',
              options: [
                { label: 'edge-cache', value: 'edge-cache' },
                { label: 'origin-direct', value: 'origin-direct' },
              ],
            },
          ],
        },
        {
          id: 'banner_notice_form',
          type: 'form',
          label: 'Tizim banner e’lonini chiqarish',
          description: 'Foydalanuvchilar oynasiga tezkor xabar yuborish',
          endpoint: '/control/broadcast',
          method: 'POST',
          scope: 'ADMIN_CONTROL',
          fields: [
            {
              name: 'target',
              label: 'Bo‘lim / Auditoriya',
              type: 'text',
              required: true,
              defaultValue: 'all-visitors',
              placeholder: 'all-visitors yoki /dashboard',
            },
            {
              name: 'message',
              label: 'E’lon matni',
              type: 'textarea',
              required: true,
              placeholder: 'Saytda texnik yangilanish...',
            },
          ],
        },
      ],
    };
  }

  return {
    version: '1.0',
    actions: [
      {
        id: 'bot_analytics',
        type: 'button',
        label: 'Bot trafik hisobotini olish',
        description: 'Faol chatlar va javob berish tezligi bo‘yicha qisqacha tahlil',
        endpoint: '/analytics/summary',
        method: 'GET',
        scope: 'READ_ONLY',
        variant: 'default',
      },
      {
        id: 'bot_power_toggle',
        type: 'toggle',
        label: 'Bot ishchi holati',
        description: 'Telegram bot xizmatini yoqish yoki to‘xtatish',
        endpoint: '/control/toggle',
        method: 'POST',
        scope: 'ADMIN_CONTROL',
        stateKey: 'running',
      },
      {
        id: 'restart_webhook',
        type: 'button',
        label: 'Webhook ulanishini qayta ishga tushirish',
        description: 'Telegram API bilan TLS webhook sessiyasini yangilash',
        endpoint: '/control/restart-webhook',
        method: 'POST',
        scope: 'ADMIN_CONTROL',
        confirmText: 'Webhook sessiyasi qayta ulansinmi?',
        variant: 'primary',
      },
      {
        id: 'broadcast_form',
        type: 'form',
        label: 'Kanal / foydalanuvchilarga xabar yuborish',
        description: 'Telegram bot orqali tezkor xabar tarqatish',
        endpoint: '/control/broadcast',
        method: 'POST',
        scope: 'ADMIN_CONTROL',
        fields: [
          {
            name: 'target',
            label: 'Qabul qiluvchi (kanal yoki chat ID)',
            type: 'text',
            required: true,
            defaultValue: '@visioncore_announcements',
            placeholder: '@kanal_nomi yoki chat_id',
          },
          {
            name: 'message',
            label: 'Xabar matni',
            type: 'textarea',
            required: true,
            placeholder: 'Foydalanuvchilarga yuboriladigan matn...',
          },
        ],
      },
      {
        id: 'bot_settings_form',
        type: 'form',
        label: 'Bot konfiguratsiyasini yangilash',
        description: 'Texnik rejim, Rate Limit va transport turini sozlash',
        endpoint: '/control/settings',
        method: 'PATCH',
        scope: 'ADMIN_CONTROL',
        fields: [
          {
            name: 'maintenanceMode',
            label: 'Texnik xizmat rejimi (Maintenance Mode)',
            type: 'boolean',
            defaultValue: false,
          },
          {
            name: 'rateLimitPerMin',
            label: 'Rate Limit (so‘rov/daq)',
            type: 'number',
            required: true,
            min: 10,
            max: 10000,
            defaultValue: 120,
          },
          {
            name: 'transportMode',
            label: 'Transport rejimi',
            type: 'select',
            required: true,
            defaultValue: 'webhook',
            options: [
              { label: 'webhook', value: 'webhook' },
              { label: 'polling', value: 'polling' },
            ],
          },
        ],
      },
    ],
  };
}
