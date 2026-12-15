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
