import { useEffect, useState, type FormEvent } from 'react';
import {
  RefreshCw,
  KeyRound,
  Lock,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Play,
  FileJson,
  ChevronDown,
  ChevronUp,
  X,
  Loader2,
  XCircle,
  Pencil,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type {
  BackgroundJobInfo,
  KeyAccessLevel,
  ManifestAction,
  ManifestField,
  ProjectItem,
  ProjectManifest,
  ProjectTelemetry,
  ProjectType,
} from '../types';

interface ProjectWorkspaceProps {
  project: ProjectItem;
  killSwitchActive: boolean;
  onRefreshProjects: () => Promise<void>;
  onProjectDeleted: () => Promise<void>;
}

function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs >= 24) {
    const days = Math.floor(hrs / 24);
    return `${days}k ${hrs % 24}s`;
  }
  return `${hrs}s ${mins}d`;
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('uz-UZ', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function buildInitialFormValues(
  manifest: ProjectManifest | null,
  telemetry: ProjectTelemetry | null
): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  if (!manifest) return result;
  for (const action of manifest.actions) {
    if (action.type !== 'form' || !action.fields) continue;
    const values: Record<string, unknown> = {};
    for (const field of action.fields) {
      const fromTelemetry = telemetry ? telemetry[field.name] : undefined;
      if (fromTelemetry !== undefined && fromTelemetry !== null) {
        values[field.name] = fromTelemetry;
      } else if (field.defaultValue !== undefined) {
        values[field.name] = field.defaultValue;
      } else if (field.type === 'boolean') {
        values[field.name] = false;
      } else if (field.type === 'select' && field.options && field.options.length > 0) {
        values[field.name] = field.options[0].value;
      } else {
        values[field.name] = '';
      }
    }
    result[action.id] = values;
  }
  return result;
}

const STANDARD_TELEMETRY_KEYS = new Set([
  'slug',
  'displayName',
  'kind',
  'running',
  'maintenanceMode',
  'rateLimitPerMin',
  'transportMode',
  'requestsToday',
  'activeUsers',
  'errorRatePct',
  'uptimeSeconds',
  'manifest',
  'messagesSent',
  'logs',
  'activeJobs',
  'ok',
  'success',
  'message',
  'error',
  'data',
]);

const EXTRA_METRIC_LABELS: Record<string, string> = {
  usersTotal: 'Jami foydalanuvchilar',
  usersBanned: 'Bloklangan foydalanuvchilar',
  moviesTotal: 'Jami filmlar',
  seriesTotal: 'Jami seriallar',
  episodesTotal: 'Jami qismlar',
  channelsActive: 'Faol kanallar',
  dbBackend: "Ma'lumotlar bazasi",
  ordersToday: 'Bugungi buyurtmalar',
  queueSize: 'Navbat hajmi',
  cacheHitRate: 'Kesh unumdorligi',
  version: 'Tugun versiyasi',
};

function humanizeMetricKey(key: string): string {
  if (EXTRA_METRIC_LABELS[key]) return EXTRA_METRIC_LABELS[key];
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : key;
}

function extractExtraMetrics(telemetry: ProjectTelemetry | null): Array<{
  key: string;
  label: string;
  value: string;
}> {
  if (!telemetry) return [];
  const items: Array<{ key: string; label: string; value: string }> = [];
  for (const [key, raw] of Object.entries(telemetry)) {
    if (STANDARD_TELEMETRY_KEYS.has(key)) continue;
    if (raw === null || raw === undefined) continue;
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      items.push({ key, label: humanizeMetricKey(key), value: raw.toLocaleString('uz-UZ') });
    } else if (typeof raw === 'boolean') {
      items.push({ key, label: humanizeMetricKey(key), value: raw ? 'Faol' : "O'chiq" });
    } else if (typeof raw === 'string' && raw.trim().length > 0 && raw.length <= 64) {
      items.push({ key, label: humanizeMetricKey(key), value: raw });
    }
  }
  return items;
}

function readTelemetryPath(telemetry: ProjectTelemetry | null, pathKey: string): unknown {
  if (!telemetry || !pathKey) return undefined;
  if (pathKey in telemetry) return telemetry[pathKey];
  if (!pathKey.includes('.')) return undefined;
  let cursor: unknown = telemetry;
  for (const segment of pathKey.split('.')) {
    if (!cursor || typeof cursor !== 'object') return undefined;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

function resolveToggleValue(action: ManifestAction, telemetry: ProjectTelemetry | null): boolean {
  if (action.stateKey) {
    const val = readTelemetryPath(telemetry, action.stateKey);
    if (typeof val === 'boolean') return val;
    if (typeof val === 'number') return val !== 0;
    if (typeof val === 'string') return val === 'true' || val === '1';
  }
  if (typeof action.currentValue === 'boolean') {
    return action.currentValue;
  }
  return Boolean(telemetry?.running);
}

interface TrackedJob extends BackgroundJobInfo {
  actionLabel?: string;
  dismissed?: boolean;
}

export function ProjectWorkspace({
  project,
  killSwitchActive,
  onRefreshProjects,
  onProjectDeleted,
}: ProjectWorkspaceProps) {
  const [telemetry, setTelemetry] = useState<ProjectTelemetry | null>(null);
  const [manifest, setManifest] = useState<ProjectManifest | null>(project.manifest);
  const [latencyMs, setLatencyMs] = useState<number | null>(project.lastLatencyMs);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  // Dynamic manifest execution state
  const [formValues, setFormValues] = useState<Record<string, Record<string, unknown>>>(() =>
    buildInitialFormValues(project.manifest, null)
  );
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [confirmActionId, setConfirmActionId] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [lastActionResult, setLastActionResult] = useState<{
    actionLabel: string;
    method: string;
    endpoint: string;
    latencyMs: number;
    data: Record<string, unknown>;
  } | null>(null);
  const [showManifestJson, setShowManifestJson] = useState(false);
  const [trackedJobs, setTrackedJobs] = useState<Record<string, TrackedJob>>({});

  // Key rotation & project editing state
  const [editingKeyTier, setEditingKeyTier] = useState<KeyAccessLevel | null>(null);
  const [newKeyInput, setNewKeyInput] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [editingProject, setEditingProject] = useState(false);
  const [editName, setEditName] = useState(project.name);
  const [editType, setEditType] = useState<ProjectType>(project.type);
  const [editUrl, setEditUrl] = useState(project.apiBaseUrl);
  const [editSaving, setEditSaving] = useState(false);

  const hasActiveReadKey =
    ((project.keys.readOnly.exists && project.keys.readOnly.isActive) ||
      (project.keys.adminControl.exists && project.keys.adminControl.isActive)) &&
    !killSwitchActive;
  const hasActiveAdminKey =
    project.keys.adminControl.exists && project.keys.adminControl.isActive && !killSwitchActive;

  const mergeActiveJobsFromTelemetry = (activeJobs?: BackgroundJobInfo[]) => {
    if (!Array.isArray(activeJobs) || activeJobs.length === 0) return;
    setTrackedJobs((prev) => {
      const next = { ...prev };
      for (const job of activeJobs) {
        if (!job?.job_id) continue;
        const existing = next[job.job_id];
        next[job.job_id] = {
          ...(existing || {}),
          ...job,
          dismissed: existing?.dismissed,
        };
      }
      return next;
    });
  };

  const loadTelemetry = async () => {
    setLoadingTelemetry(true);
    setTelemetryError(null);
    try {
      const res = await api.getProjectTelemetry(project.id);
      const resolvedManifest = res.manifest ?? project.manifest;
      setTelemetry(res.telemetry);
      setManifest(resolvedManifest);
      setLatencyMs(res.latencyMs);
      mergeActiveJobsFromTelemetry(res.telemetry?.activeJobs);
      setFormValues((prev) => {
        const fresh = buildInitialFormValues(resolvedManifest, res.telemetry);
        const merged: Record<string, Record<string, unknown>> = {};
        for (const key of Object.keys(fresh)) {
          merged[key] = { ...fresh[key], ...(prev[key] || {}) };
          // Keep telemetry-backed settings synced when present
          if (res.telemetry) {
            for (const fKey of Object.keys(fresh[key])) {
              if (res.telemetry[fKey] !== undefined) {
                merged[key][fKey] = fresh[key][fKey];
              }
            }
          }
        }
        return merged;
      });
      await onRefreshProjects();
    } catch (err) {
      setTelemetry(null);
      setTelemetryError(err instanceof ApiError ? err.message : "Ma'lumot olishda xatolik yuz berdi.");
      await onRefreshProjects();
    } finally {
      setLoadingTelemetry(false);
    }
  };

  useEffect(() => {
    setManifest(project.manifest);
    setFormValues(buildInitialFormValues(project.manifest, null));
    setActionFeedback(null);
    setLastActionResult(null);
    setTrackedJobs({});
    setConfirmActionId(null);
    setEditingKeyTier(null);
    setEditingProject(false);
    setEditName(project.name);
    setEditType(project.type);
    setEditUrl(project.apiBaseUrl);
    setConfirmDelete(false);
    setShowManifestJson(false);
    void loadTelemetry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, killSwitchActive]);

  const runningJobIds = Object.values(trackedJobs)
    .filter((j) => !j.dismissed && (j.status === 'running' || j.status === 'pending' || j.status === 'queued'))
    .map((j) => j.job_id)
    .join(',');

  useEffect(() => {
    if (!runningJobIds || killSwitchActive) return;
    let cancelled = false;

    const pollRunningJobs = async () => {
      const ids = runningJobIds.split(',').filter(Boolean);
      let anyFinished = false;

      for (const jobId of ids) {
        if (cancelled) return;
        try {
          const res = await api.getProjectJobStatus(project.id, jobId);
          if (cancelled) return;
          const updatedJob = res.job;
          setTrackedJobs((prev) => ({
            ...prev,
            [jobId]: {
              ...(prev[jobId] || {}),
              ...updatedJob,
              job_id: jobId,
            },
          }));
          if (updatedJob.status !== 'running' && updatedJob.status !== 'pending' && updatedJob.status !== 'queued') {
            anyFinished = true;
          }
        } catch {
          // Fallback: refresh /status activeJobs if dedicated /jobs/{job_id} endpoint isn't implemented on node
          try {
            const telRes = await api.getProjectTelemetry(project.id);
            if (cancelled) return;
            setTelemetry(telRes.telemetry);
            setLatencyMs(telRes.latencyMs);
            const matched = telRes.telemetry?.activeJobs?.find((j) => j.job_id === jobId);
            if (matched) {
              setTrackedJobs((prev) => ({
                ...prev,
                [jobId]: {
                  ...(prev[jobId] || {}),
                  ...matched,
                },
              }));
              if (matched.status !== 'running' && matched.status !== 'pending' && matched.status !== 'queued') {
                anyFinished = true;
              }
            }
          } catch {
            // keep waiting until next cycle or user dismisses
          }
        }
      }

      if (anyFinished && !cancelled) {
        await loadTelemetry();
      }
    };

    const timer = window.setInterval(() => {
      void pollRunningJobs();
    }, 1800);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningJobIds, project.id, killSwitchActive]);

  const executeAction = async (action: ManifestAction, payload: Record<string, unknown> = {}) => {
    setBusyActionId(action.id);
    setActionFeedback(null);
    setConfirmActionId(null);
    try {
      const res = await api.executeManifestAction(project.id, action.id, payload);
      setLastActionResult({
        actionLabel: action.label,
        method: res.method,
        endpoint: res.endpoint,
        latencyMs: res.latencyMs,
        data: res.result,
      });

      const nestedData =
        res.result?.data && typeof res.result.data === 'object'
          ? (res.result.data as Record<string, unknown>)
          : null;
      const returnedJobId =
        typeof nestedData?.job_id === 'string'
          ? nestedData.job_id
          : typeof res.result?.job_id === 'string'
          ? String(res.result.job_id)
          : null;

      if (returnedJobId) {
        const jobStatus = String(nestedData?.status || res.result?.status || 'running');
        setTrackedJobs((prev) => ({
          ...prev,
          [returnedJobId]: {
            job_id: returnedJobId,
            status: jobStatus,
            action: action.id,
            actionLabel: action.label,
            message: typeof res.result?.message === 'string' ? res.result.message : undefined,
            progress: typeof nestedData?.progress === 'number' ? nestedData.progress : undefined,
            result: nestedData?.result ?? res.result?.result,
            startedAt: new Date().toISOString(),
          },
        }));
      }

      const resultMsg =
        typeof res.result?.message === 'string'
          ? res.result.message
          : `${action.label} muvaffaqiyatli bajarildi (${res.latencyMs} ms).`;
      setActionFeedback({ kind: 'ok', text: resultMsg });
      if (action.type === 'form') {
        // Clear text/textarea fields that have no telemetry backing (like broadcast message)
        setFormValues((prev) => {
          const next = { ...(prev[action.id] || {}) };
          for (const field of action.fields || []) {
            if (field.type === 'textarea' && !field.defaultValue) {
              next[field.name] = '';
            }
          }
          return { ...prev, [action.id]: next };
        });
      }
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Dinamik amalni bajarib bo‘lmadi.',
      });
    } finally {
      setBusyActionId(null);
    }
  };

  const handleFieldChange = (actionId: string, field: ManifestField, value: unknown) => {
    setFormValues((prev) => ({
      ...prev,
      [actionId]: {
        ...(prev[actionId] || {}),
        [field.name]: value,
      },
    }));
  };

  const handleDynamicFormSubmit = async (e: FormEvent, action: ManifestAction) => {
    e.preventDefault();
    const rawValues = formValues[action.id] || {};
    const payload: Record<string, unknown> = {};

    for (const field of action.fields || []) {
      const val = rawValues[field.name];
      if (field.type === 'number') {
        const num = Number(val);
        if (!Number.isFinite(num)) {
          setActionFeedback({ kind: 'err', text: `'${field.label}' maydoni raqam bo'lishi kerak.` });
          return;
        }
        payload[field.name] = num;
      } else if (field.type === 'boolean') {
        payload[field.name] = Boolean(val);
      } else {
        payload[field.name] = typeof val === 'string' ? val.trim() : String(val ?? '');
      }
    }

    await executeAction(action, payload);
  };

  const handleRotateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingKeyTier || !newKeyInput.trim()) return;
    setKeyBusy(true);
    setActionFeedback(null);
    try {
      await api.updateProjectKey(project.id, {
        accessLevel: editingKeyTier,
        plainKey: newKeyInput.trim(),
      });
      setEditingKeyTier(null);
      setNewKeyInput('');
      setActionFeedback({
        kind: 'ok',
        text: `${editingKeyTier} kaliti AES-256-GCM bilan shifrlab yangilandi.`,
      });
      await onRefreshProjects();
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Kalitni yangilashda xatolik.',
      });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleToggleKeyActive = async (level: KeyAccessLevel, currentActive: boolean) => {
    setKeyBusy(true);
    setActionFeedback(null);
    try {
      await api.updateProjectKey(project.id, {
        accessLevel: level,
        isActive: !currentActive,
      });
      setActionFeedback({
        kind: 'ok',
        text: !currentActive ? `${level} kaliti faollashtirildi.` : `${level} kaliti vaqtincha bloklandi.`,
      });
      await onRefreshProjects();
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Kalit holatini o‘zgartirib bo‘lmadi.',
      });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleDeleteProject = async () => {
    setKeyBusy(true);
    try {
      await api.deleteProject(project.id);
      await onProjectDeleted();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : "Loyihani o'chirishda xatolik.",
      });
      setKeyBusy(false);
    }
  };

  const handleSaveProjectEdit = async (e: FormEvent) => {
    e.preventDefault();
    setEditSaving(true);
    setActionFeedback(null);
    try {
      await api.updateProject(project.id, {
        name: editName.trim(),
        type: editType,
        apiBaseUrl: editUrl.trim(),
      });
      setEditingProject(false);
      setActionFeedback({
        kind: 'ok',
        text: 'Loyiha sozlamalari yangilandi.',
      });
      await onRefreshProjects();
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Loyiha sozlamalarini saqlashda xatolik.',
      });
    } finally {
      setEditSaving(false);
    }
  };

  const canExecuteScope = (scope: KeyAccessLevel) =>
    scope === 'ADMIN_CONTROL' ? hasActiveAdminKey : hasActiveReadKey;

  const renderDynamicActionCard = (action: ManifestAction) => {
    const allowed = canExecuteScope(action.scope);
    const isBusy = busyActionId === action.id;

    if (action.type === 'toggle') {
      const currentValue = resolveToggleValue(action, telemetry);
      return (
        <div
          key={action.id}
          className={`bg-[#131B29] border border-[#1E293B] rounded-lg p-4 flex items-center justify-between gap-4 ${
            !allowed ? 'opacity-65' : ''
          }`}
        >
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-medium text-slate-100">{action.label}</span>
              <span className="font-mono-tabular text-[11px] text-slate-500">
                {action.scope} · {action.method} {action.endpoint}
              </span>
            </div>
            {action.description && <p className="text-xs text-slate-400">{action.description}</p>}
            <div className="text-xs text-slate-400">
              Holat:{' '}
              <span className={currentValue ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
                {currentValue ? 'Faol (ON)' : "O'chirilgan (OFF)"}
              </span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={currentValue}
            disabled={!allowed || isBusy || Boolean(busyActionId)}
            onClick={() => void executeAction(action, { value: !currentValue })}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
              currentValue
                ? 'bg-emerald-600/80 border-emerald-500'
                : 'bg-[#0B0F17] border-[#1E293B]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                currentValue ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      );
    }

    if (action.type === 'button') {
      const isConfirming = confirmActionId === action.id;
      const btnStyle =
        action.variant === 'danger'
          ? 'bg-red-600 hover:bg-red-500 text-white'
          : action.variant === 'primary'
          ? 'bg-blue-600 hover:bg-blue-500 text-white'
          : 'bg-[#0B0F17] hover:bg-[#182234] text-slate-200 border border-[#1E293B]';

      return (
        <div
          key={action.id}
          className={`bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-3 ${
            !allowed ? 'opacity-65' : ''
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <div className="text-sm font-medium text-slate-100">{action.label}</div>
              {action.description && <p className="text-xs text-slate-400">{action.description}</p>}
              <div className="font-mono-tabular text-[11px] text-slate-500">
                {action.scope} · {action.method} {action.endpoint}
              </div>
            </div>

            {!isConfirming && (
              <button
                type="button"
                disabled={!allowed || Boolean(busyActionId)}
                onClick={() => {
                  if (action.confirmText) {
                    setConfirmActionId(action.id);
                  } else {
                    void executeAction(action, {});
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${btnStyle}`}
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isBusy ? 'Bajarilmoqda...' : 'Ishga tushirish'}</span>
              </button>
            )}
          </div>

          {isConfirming && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-[#1E293B]">
              <span className="text-xs text-amber-300">{action.confirmText}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={Boolean(busyActionId)}
                  onClick={() => void executeAction(action, {})}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-500 rounded-md whitespace-nowrap"
                >
                  Tasdiqlash
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmActionId(null)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-300 bg-[#0B0F17] border border-[#1E293B] rounded-md whitespace-nowrap"
                >
                  Bekor
                </button>
              </div>
            </div>
          )}
        </div>
      );
    }

    // Dynamic Form Action
    const values = formValues[action.id] || {};
    return (
      <form
        key={action.id}
        onSubmit={(e) => void handleDynamicFormSubmit(e, action)}
        className={`bg-[#131B29] border border-[#1E293B] rounded-lg p-5 space-y-4 ${
          !allowed ? 'opacity-65' : ''
        }`}
      >
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-slate-100">{action.label}</h3>
            {!allowed && <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
          </div>
          {action.description && <p className="text-xs text-slate-400">{action.description}</p>}
          <div className="font-mono-tabular text-[11px] text-slate-500">
            {action.scope} · {action.method} {action.endpoint}
          </div>
        </div>

        <div className="space-y-3">
          {(action.fields || []).map((field) => {
            const val = values[field.name];
            if (field.type === 'boolean') {
              return (
                <label
                  key={field.name}
                  className="flex items-center justify-between py-2 border-b border-[#1E293B] cursor-pointer"
                >
                  <span className="text-xs text-slate-300">{field.label}</span>
                  <input
                    type="checkbox"
                    disabled={!allowed}
                    checked={Boolean(val)}
                    onChange={(e) => handleFieldChange(action.id, field, e.target.checked)}
                    className="rounded border-slate-700 bg-[#0B0F17] text-blue-600"
                  />
                </label>
              );
            }

            if (field.type === 'textarea') {
              return (
                <div key={field.name} className="space-y-1.5">
                  <label className="block text-xs text-slate-400">
                    {field.label}
                    {field.required && <span className="text-red-400 ml-1">*</span>}
                  </label>
                  <textarea
                    rows={3}
                    required={field.required}
                    disabled={!allowed}
                    value={String(val ?? '')}
                    placeholder={field.placeholder}
                    onChange={(e) => handleFieldChange(action.id, field, e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs text-slate-100 resize-none disabled:opacity-50"
                  />
                </div>
              );
            }

            if (field.type === 'select') {
              return (
                <div key={field.name} className="space-y-1.5">
                  <label className="block text-xs text-slate-400">
                    {field.label}
                    {field.required && <span className="text-red-400 ml-1">*</span>}
                  </label>
                  <select
                    required={field.required}
                    disabled={!allowed}
                    value={String(val ?? '')}
                    onChange={(e) => handleFieldChange(action.id, field, e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100 disabled:opacity-50"
                  >
                    {(field.options || []).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            }

            return (
              <div key={field.name} className="space-y-1.5">
                <label className="block text-xs text-slate-400">
                  {field.label}
                  {field.required && <span className="text-red-400 ml-1">*</span>}
                </label>
                <input
                  type={field.type === 'number' ? 'number' : 'text'}
                  required={field.required}
                  disabled={!allowed}
                  min={field.min}
                  max={field.max}
                  value={val === undefined || val === null ? '' : String(val)}
                  placeholder={field.placeholder}
                  onChange={(e) => handleFieldChange(action.id, field, e.target.value)}
                  className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100 disabled:opacity-50"
                />
              </div>
            );
          })}
        </div>

        <button
          type="submit"
          disabled={!allowed || Boolean(busyActionId)}
          className="w-full py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-45 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          {isBusy ? 'Yuborilmoqda...' : 'Yuborish va saqlash'}
        </button>
      </form>
    );
  };

  const typeLabel =
    project.type === 'telegram_bot'
      ? 'Telegram Bot'
      : project.type === 'web_app'
      ? 'Web Ilova'
      : 'Veb-Sayt';

  const statusText = killSwitchActive
    ? 'Kill Switch Bloklangan'
    : project.status === 'online'
    ? 'Onlayn'
    : project.status === 'locked'
    ? 'Kalit Bloklangan'
    : 'Offlayn';

  const statusColor = killSwitchActive || project.status !== 'online' ? 'text-red-400' : 'text-emerald-400';

  const readOnlyActions = (manifest?.actions || []).filter((a) => a.scope === 'READ_ONLY');
  const adminActions = (manifest?.actions || []).filter((a) => a.scope === 'ADMIN_CONTROL');
  const adminSimpleActions = adminActions.filter((a) => a.type === 'toggle' || a.type === 'button');
  const adminFormActions = adminActions.filter((a) => a.type === 'form');

  return (
    <div className="space-y-8">
      {/* Project Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-6 border-b border-[#1E293B]">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="font-display text-2xl font-semibold text-slate-100">{project.name}</h1>
            <span className={`text-xs font-medium ${statusColor}`}>{statusText}</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-400 flex-wrap font-mono-tabular">
            <span>{typeLabel}</span>
            <span aria-hidden="true">·</span>
            <span>Tashqi HTTP(S) Tugun</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-300">{project.apiBaseUrl}</span>
            {latencyMs !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{latencyMs} ms</span>
              </>
            )}
            {manifest && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-blue-400">{manifest.actions.length} ta dinamik amal</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => {
              setEditName(project.name);
              setEditType(project.type);
              setEditUrl(project.apiBaseUrl);
              setEditingProject((prev) => !prev);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 bg-[#131B29] hover:bg-[#182234] border border-[#1E293B] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Pencil className="w-3.5 h-3.5 text-slate-400" />
            <span>Tahrirlash</span>
          </button>

          <button
            type="button"
            onClick={() => setShowManifestJson((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-300 bg-[#131B29] hover:bg-[#182234] border border-[#1E293B] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <FileJson className="w-3.5 h-3.5 text-blue-400" />
            <span>Manifest JSON</span>
            {showManifestJson ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => void loadTelemetry()}
            disabled={loadingTelemetry}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#131B29] hover:bg-[#182234] border border-[#1E293B] rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingTelemetry ? 'animate-spin' : ''}`} />
            <span>Yangilash</span>
          </button>

          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-400 hover:text-red-400 bg-[#131B29] border border-[#1E293B] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>O'chirish</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDeleteProject}
                disabled={keyBusy}
                className="px-3 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-500 rounded-md whitespace-nowrap shrink-0"
              >
                Tasdiqlash
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-2 text-xs font-medium text-slate-300 bg-[#131B29] border border-[#1E293B] rounded-md whitespace-nowrap shrink-0"
              >
                Bekor
              </button>
            </div>
          )}
        </div>
      </div>

      {editingProject && (
        <form
          onSubmit={handleSaveProjectEdit}
          className="bg-[#131B29] border border-blue-500/40 rounded-lg p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-medium text-slate-100">Loyiha ulanish sozlamalarini tahrirlash</h3>
            <button
              type="button"
              onClick={() => setEditingProject(false)}
              className="p-1 text-slate-400 hover:text-slate-200"
              aria-label="Yopish"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Loyiha nomi</label>
              <input
                type="text"
                required
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs text-slate-100"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Loyiha turi</label>
              <select
                value={editType}
                onChange={(e) => setEditType(e.target.value as ProjectType)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs text-slate-100"
              >
                <option value="telegram_bot">Telegram Bot</option>
                <option value="web_app">Web Ilova</option>
                <option value="website">Veb-Sayt</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">Tashqi API URL manzili</label>
              <input
                type="url"
                required
                value={editUrl}
                onChange={(e) => setEditUrl(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100"
              />
            </div>
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingProject(false)}
              className="px-3.5 py-2 text-xs font-medium text-slate-300 bg-[#0B0F17] border border-[#1E293B] rounded-md"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              disabled={editSaving}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md"
            >
              {editSaving ? 'Saqlanmoqda...' : 'Saqlash'}
            </button>
          </div>
        </form>
      )}

      {showManifestJson && (
        <div className="bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1E293B] flex items-center justify-between text-xs">
            <span className="font-medium text-slate-300">Yuklangan Dinamik Manifest Sxemasi</span>
            <span className="font-mono-tabular text-slate-500">
              {manifest ? `v${manifest.version} · ${manifest.actions.length} actions` : 'Manifest topilmadi'}
            </span>
          </div>
          <pre className="p-4 text-[11px] font-mono-tabular text-slate-300 overflow-x-auto max-h-72 overflow-y-auto bg-[#0B0F17]/60">
            {manifest
              ? JSON.stringify(manifest, null, 2)
              : "// Loyiha /status yoki /manifest endpointidan JSON manifest qaytarmadi."}
          </pre>
        </div>
      )}

      {actionFeedback && (
        <div
          className={`flex items-center gap-2.5 px-4 py-3 rounded-md border text-xs ${
            actionFeedback.kind === 'ok'
              ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-200'
              : 'bg-red-950/40 border-red-900/60 text-red-200'
          }`}
        >
          {actionFeedback.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{actionFeedback.text}</span>
        </div>
      )}

      {Object.values(trackedJobs).some((j) => !j.dismissed) && (
        <div className="space-y-3">
          <div className="text-xs font-medium text-slate-400">Fon vazifalari (Background Jobs)</div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {Object.values(trackedJobs)
              .filter((j) => !j.dismissed)
              .map((job) => {
                const isRunning =
                  job.status === 'running' || job.status === 'pending' || job.status === 'queued';
                const isFailed = job.status === 'failed' || job.status === 'error';
                const borderColor = isRunning
                  ? 'border-blue-500/40'
                  : isFailed
                  ? 'border-red-900/60'
                  : 'border-emerald-900/50';
                return (
                  <div
                    key={job.job_id}
                    className={`bg-[#131B29] border ${borderColor} rounded-lg p-4 space-y-2.5`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        {isRunning ? (
                          <Loader2 className="w-4 h-4 text-blue-400 animate-spin shrink-0" />
                        ) : isFailed ? (
                          <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-100 truncate">
                            {job.actionLabel || job.action || 'Fon vazifasi'}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-slate-400 truncate">
                            {job.job_id} ·{' '}
                            <span
                              className={
                                isRunning
                                  ? 'text-blue-400'
                                  : isFailed
                                  ? 'text-red-400'
                                  : 'text-emerald-400'
                              }
                            >
                              {isRunning
                                ? 'Bajarilmoqda'
                                : isFailed
                                ? 'Xatolik (failed)'
                                : 'Tugallandi (completed)'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setTrackedJobs((prev) => ({
                            ...prev,
                            [job.job_id]: { ...prev[job.job_id], dismissed: true },
                          }))
                        }
                        className="p-1 text-slate-500 hover:text-slate-200"
                        aria-label="Vazifani yopish"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {typeof job.progress === 'number' && isRunning && (
                      <div className="w-full h-1.5 bg-[#0B0F17] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-500 transition-all"
                          style={{ width: `${Math.max(5, Math.min(100, job.progress))}%` }}
                        />
                      </div>
                    )}

                    {(job.message || job.error) && (
                      <div className={`text-xs ${isFailed ? 'text-red-300' : 'text-slate-300'}`}>
                        {job.error || job.message}
                      </div>
                    )}

                    {job.result !== undefined && job.result !== null && !isRunning && (
                      <pre className="p-2.5 rounded bg-[#0B0F17] border border-[#1E293B] text-[11px] font-mono-tabular text-slate-300 overflow-x-auto max-h-28 overflow-y-auto">
                        {typeof job.result === 'string'
                          ? job.result
                          : JSON.stringify(job.result, null, 2)}
                      </pre>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {lastActionResult && (
        <div className="bg-[#131B29] border border-blue-500/35 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1E293B] flex items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium text-slate-200">{lastActionResult.actionLabel}</span>
              <span className="font-mono-tabular text-slate-400">
                · {lastActionResult.method} {lastActionResult.endpoint} · {lastActionResult.latencyMs} ms
              </span>
            </div>
            <button
              type="button"
              onClick={() => setLastActionResult(null)}
              className="p-1 text-slate-400 hover:text-slate-200"
              aria-label="Natijani yopish"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <pre className="p-4 text-[11px] font-mono-tabular text-slate-300 overflow-x-auto max-h-48 overflow-y-auto bg-[#0B0F17]/60">
            {JSON.stringify(lastActionResult.data, null, 2)}
          </pre>
        </div>
      )}

      {telemetryError && (
        <div className="flex items-start gap-2.5 px-4 py-3.5 rounded-md bg-red-950/35 border border-red-900/60 text-xs text-red-200">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{telemetryError}</span>
        </div>
      )}

      {/* SECTION 1: READ_ONLY Telemetry, Manifest READ_ONLY Actions & Logs */}
      <section className="space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Statistika va Holat (READ_ONLY)
          </h2>
          <span className="text-xs text-slate-400 font-mono-tabular">
            {project.keys.readOnly.exists
              ? `Kalit: ${project.keys.readOnly.fingerprint} · ${project.keys.readOnly.isActive ? 'Faol' : 'Bloklangan'}`
              : 'READ_ONLY kalit biriktirilmagan'}
          </span>
        </div>

        {loadingTelemetry && !telemetry ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 bg-[#131B29] border border-[#1E293B] rounded-lg animate-pulse" />
            ))}
          </div>
        ) : telemetry ? (
          <>
            {(() => {
              const standardCards: Array<{ key: string; label: string; value: string; tone?: string }> = [];
              if (typeof telemetry.running === 'boolean') {
                standardCards.push({
                  key: 'running',
                  label: 'Xizmat holati',
                  value: telemetry.running ? 'Faol' : "To'xtatilgan",
                  tone: telemetry.running ? 'text-emerald-400' : 'text-red-400',
                });
              }
              if (typeof telemetry.requestsToday === 'number') {
                standardCards.push({
                  key: 'requestsToday',
                  label: "Kunlik so'rovlar",
                  value: telemetry.requestsToday.toLocaleString('uz-UZ'),
                });
              }
              if (typeof telemetry.activeUsers === 'number') {
                standardCards.push({
                  key: 'activeUsers',
                  label: 'Faol foydalanuvchilar',
                  value: telemetry.activeUsers.toLocaleString('uz-UZ'),
                });
              }
              if (typeof telemetry.errorRatePct === 'number') {
                standardCards.push({
                  key: 'errorRatePct',
                  label: 'Xatolik darajasi',
                  value: `${telemetry.errorRatePct.toFixed(2)}%`,
                });
              }
              if (typeof telemetry.uptimeSeconds === 'number') {
                standardCards.push({
                  key: 'uptimeSeconds',
                  label: 'Uzluksiz ishlash',
                  value: formatDuration(telemetry.uptimeSeconds),
                });
              }
              if (typeof telemetry.maintenanceMode === 'boolean') {
                standardCards.push({
                  key: 'maintenanceMode',
                  label: 'Texnik rejim',
                  value: telemetry.maintenanceMode ? 'Yoqilgan' : "O'chirilgan",
                });
              }
              if (typeof telemetry.transportMode === 'string' && telemetry.transportMode.trim()) {
                standardCards.push({
                  key: 'transportMode',
                  label: 'Transport',
                  value: telemetry.transportMode,
                });
              }
              if (typeof telemetry.rateLimitPerMin === 'number') {
                standardCards.push({
                  key: 'rateLimitPerMin',
                  label: 'Rate Limit',
                  value: `${telemetry.rateLimitPerMin}/daq`,
                });
              }

              const extraMetrics = extractExtraMetrics(telemetry);
              const allCards: Array<{ key: string; label: string; value: string; tone?: string }> = [
                ...standardCards,
                ...extraMetrics.map((m) => ({ key: m.key, label: m.label, value: m.value })),
              ];

              if (allCards.length === 0) {
                return (
                  <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-5 text-xs text-slate-400">
                    Tugun onlayn javob berdi, lekin /status ichida qo‘shimcha metrika maydonlari qaytarilmadi.
                  </div>
                );
              }

              return (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  {allCards.map((card) => (
                    <div
                      key={card.key}
                      className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5"
                    >
                      <div className="text-xs text-slate-400 truncate" title={card.key}>
                        {card.label}
                      </div>
                      <div
                        className={`text-xl font-semibold font-mono-tabular truncate ${
                          card.tone || 'text-slate-100'
                        }`}
                      >
                        {card.value}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}

            {readOnlyActions.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {readOnlyActions.map((action) => renderDynamicActionCard(action))}
              </div>
            )}

            {/* Operational Logs Table */}
            <div className="bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-[#1E293B] flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Tugun operatsion loglari</span>
                <span className="text-xs text-slate-500 font-mono-tabular">
                  {(telemetry.logs || []).length} ta yozuv
                </span>
              </div>
              {!telemetry.logs || telemetry.logs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">Hozircha loglar mavjud emas.</div>
              ) : (
                <div className="divide-y divide-[#1E293B] max-h-64 overflow-y-auto">
                  {telemetry.logs.map((log) => (
                    <div
                      key={log.id}
                      className="px-4 py-2.5 flex items-start gap-4 text-xs hover:bg-[#182234]/60 transition-colors"
                    >
                      <span className="font-mono-tabular text-slate-500 shrink-0 w-20">
                        {formatTime(log.timestamp)}
                      </span>
                      <span
                        className={`font-mono-tabular font-medium shrink-0 w-12 ${
                          log.level === 'ERROR'
                            ? 'text-red-400'
                            : log.level === 'WARN'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }`}
                      >
                        {log.level}
                      </span>
                      <span className="text-slate-300 leading-relaxed">{log.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-6 text-center text-xs text-slate-400">
            Telemetriya ma'lumotlari mavjud emas. Yuqoridagi xatolikni tekshiring yoki aloqani yangilang.
          </div>
        )}
      </section>

      {/* SECTION 2: Dynamic Manifest ADMIN_CONTROL Functions */}
      <section className="space-y-4 pt-4 border-t border-[#1E293B]">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Dinamik Boshqaruv Markazi (ADMIN_CONTROL)
          </h2>
          <span className="text-xs text-slate-400 font-mono-tabular">
            {project.keys.adminControl.exists
              ? `Kalit: ${project.keys.adminControl.fingerprint} · ${project.keys.adminControl.isActive ? 'Faol' : 'Bloklangan'}`
              : 'ADMIN_CONTROL kaliti yo‘q'}
          </span>
        </div>

        {!hasActiveAdminKey && (
          <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-sm font-medium text-slate-200">
                  {killSwitchActive
                    ? 'Kill Switch faol — barcha boshqaruv amallari qulflangan'
                    : 'Faqat READ_ONLY ruxsati mavjud'}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {killSwitchActive
                    ? "Aloqani tiklash uchun yuqori paneldagi Kill Switch tugmasidan foydalaning."
                    : "Manifestdagi ADMIN_CONTROL tugmalari va formalarini ishlatish uchun ADMIN_CONTROL API kalitini qo'shing yoki faollashtiring."}
                </p>
              </div>
            </div>
            {!killSwitchActive && (
              <button
                type="button"
                onClick={() => {
                  setEditingKeyTier('ADMIN_CONTROL');
                  setNewKeyInput('');
                }}
                className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md whitespace-nowrap shrink-0"
              >
                ADMIN_CONTROL kalit qo'shish
              </button>
            )}
          </div>
        )}

        {!manifest || adminActions.length === 0 ? (
          <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-6 text-center text-xs text-slate-400">
            {!manifest
              ? "Loyihadan dinamik boshqaruv manifesti hali yuklanmadi. 'Yangilash' tugmasini bosing."
              : "Ushbu loyiha manifestida ADMIN_CONTROL darajasidagi amallar e'lon qilinmagan."}
          </div>
        ) : (
          <div className="space-y-5">
            {adminSimpleActions.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {adminSimpleActions.map((action) => renderDynamicActionCard(action))}
              </div>
            )}

            {adminFormActions.length > 0 && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {adminFormActions.map((action) => renderDynamicActionCard(action))}
              </div>
            )}
          </div>
        )}

        {telemetry && telemetry.messagesSent && telemetry.messagesSent.length > 0 && (
          <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-2">
            <div className="text-xs font-medium text-slate-400">So'nggi yuborilgan xabarlar</div>
            <div className="space-y-1.5 max-h-32 overflow-y-auto">
              {telemetry.messagesSent.slice(0, 5).map((m) => (
                <div key={m.id} className="text-xs text-slate-300 flex items-baseline justify-between gap-3">
                  <span className="truncate">
                    <span className="font-mono-tabular text-blue-400">{m.target}:</span> {m.message}
                  </span>
                  <span className="font-mono-tabular text-slate-500 shrink-0">{formatTime(m.sentAt)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* SECTION 3: Encrypted Key Vault Management */}
      <section className="space-y-4 pt-4 border-t border-[#1E293B]">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Shifrlangan API Kalitlar (AES-256-GCM)
          </h2>
          <span className="text-xs text-slate-500">Kalitlar faqat RAM xotirasida so'rov vaqtida deshifrlanadi</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(['READ_ONLY', 'ADMIN_CONTROL'] as KeyAccessLevel[]).map((tier) => {
            const meta = tier === 'READ_ONLY' ? project.keys.readOnly : project.keys.adminControl;
            return (
              <div key={tier} className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-slate-400" />
                    <span className="font-mono-tabular text-xs font-semibold text-slate-200">{tier}</span>
                  </div>
                  <span
                    className={`text-xs font-medium ${
                      !meta.exists
                        ? 'text-slate-500'
                        : meta.isActive
                        ? 'text-emerald-400'
                        : 'text-red-400'
                    }`}
                  >
                    {!meta.exists ? 'Kiritilmagan' : meta.isActive ? 'Faol' : 'Bloklangan'}
                  </span>
                </div>

                <div className="text-xs text-slate-400 font-mono-tabular">
                  {meta.exists ? `Barmoq izi: ${meta.fingerprint}` : 'Ushbu daraja uchun kalit saqlanmagan'}
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingKeyTier(editingKeyTier === tier ? null : tier);
                      setNewKeyInput('');
                    }}
                    className="px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0B0F17] hover:bg-slate-900 border border-[#1E293B] rounded transition-colors whitespace-nowrap shrink-0"
                  >
                    {meta.exists ? 'Kalitni yangilash' : "Kalit qo'shish"}
                  </button>

                  {meta.exists && (
                    <button
                      type="button"
                      disabled={keyBusy || killSwitchActive}
                      onClick={() => void handleToggleKeyActive(tier, meta.isActive)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-[#0B0F17] border border-[#1E293B] rounded transition-colors disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      {meta.isActive ? "O'chirish" : 'Yoqish'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {editingKeyTier && (
          <form
            onSubmit={handleRotateKey}
            className="bg-[#131B29] border border-blue-500/40 rounded-lg p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <input
              type="text"
              required
              value={newKeyInput}
              onChange={(e) => setNewKeyInput(e.target.value)}
              placeholder={`${editingKeyTier} uchun yangi API kalitni kiriting...`}
              className="flex-1 px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="submit"
                disabled={keyBusy}
                className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md whitespace-nowrap shrink-0"
              >
                Shifrlab saqlash
              </button>
              <button
                type="button"
                onClick={() => setEditingKeyTier(null)}
                className="px-3 py-2 text-xs font-medium text-slate-300 bg-[#0B0F17] border border-[#1E293B] rounded-md whitespace-nowrap shrink-0"
              >
                Bekor
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
