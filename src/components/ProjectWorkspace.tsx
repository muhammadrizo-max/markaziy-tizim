import { useEffect, useState, type FormEvent } from 'react';
import {
  RefreshCw,
  Power,
  Send,
  Settings,
  KeyRound,
  Lock,
  Trash2,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { KeyAccessLevel, ProjectItem, ProjectTelemetry } from '../types';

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

export function ProjectWorkspace({
  project,
  killSwitchActive,
  onRefreshProjects,
  onProjectDeleted,
}: ProjectWorkspaceProps) {
  const [telemetry, setTelemetry] = useState<ProjectTelemetry | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(project.lastLatencyMs);
  const [loadingTelemetry, setLoadingTelemetry] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);

  // Admin control states
  const [broadcastTarget, setBroadcastTarget] = useState('@visioncore_announcements');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [rateLimitPerMin, setRateLimitPerMin] = useState(120);
  const [transportMode, setTransportMode] = useState('webhook');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Key rotation state
  const [editingKeyTier, setEditingKeyTier] = useState<KeyAccessLevel | null>(null);
  const [newKeyInput, setNewKeyInput] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const hasActiveAdminKey = project.keys.adminControl.exists && project.keys.adminControl.isActive && !killSwitchActive;

  const loadTelemetry = async () => {
    setLoadingTelemetry(true);
    setTelemetryError(null);
    try {
      const res = await api.getProjectTelemetry(project.id);
      setTelemetry(res.telemetry);
      setLatencyMs(res.latencyMs);
      setMaintenanceMode(res.telemetry.maintenanceMode);
      setRateLimitPerMin(res.telemetry.rateLimitPerMin);
      setTransportMode(res.telemetry.transportMode);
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
    setActionFeedback(null);
    setEditingKeyTier(null);
    setConfirmDelete(false);
    void loadTelemetry();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, killSwitchActive]);

  const handleToggleRunning = async () => {
    if (!telemetry) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      const nextRunning = !telemetry.running;
      await api.sendControlCommand(project.id, 'toggle', { running: nextRunning });
      setActionFeedback({
        kind: 'ok',
        text: nextRunning ? 'Xizmat muvaffaqiyatli ishga tushirildi.' : "Xizmat to'xtatildi.",
      });
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Buyruq bajarilmadi.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSendBroadcast = async (e: FormEvent) => {
    e.preventDefault();
    if (!broadcastTarget.trim() || !broadcastMessage.trim()) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      await api.sendControlCommand(project.id, 'broadcast', {
        target: broadcastTarget.trim(),
        message: broadcastMessage.trim(),
      });
      setBroadcastMessage('');
      setActionFeedback({ kind: 'ok', text: 'Xabar muvaffaqiyatli yuborildi.' });
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Xabar yuborishda xatolik.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setActionBusy(true);
    setActionFeedback(null);
    try {
      await api.sendControlCommand(project.id, 'settings', {
        maintenanceMode,
        rateLimitPerMin: Number(rateLimitPerMin),
        transportMode,
      });
      setActionFeedback({ kind: 'ok', text: 'Tugun sozlamalari saqlandi.' });
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Sozlamalarni saqlashda xatolik.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleRotateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingKeyTier || !newKeyInput.trim()) return;
    setActionBusy(true);
    setActionFeedback(null);
    try {
      await api.updateProjectKey(project.id, {
        accessLevel: editingKeyTier,
        plainKey: newKeyInput.trim(),
      });
      setEditingKeyTier(null);
      setNewKeyInput('');
      setActionFeedback({ kind: 'ok', text: `${editingKeyTier} kaliti AES-256-GCM bilan shifrlab yangilandi.` });
      await onRefreshProjects();
      await loadTelemetry();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Kalitni yangilashda xatolik.',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleKeyActive = async (level: KeyAccessLevel, currentActive: boolean) => {
    setActionBusy(true);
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
      setActionBusy(false);
    }
  };

  const handleDeleteProject = async () => {
    setActionBusy(true);
    try {
      await api.deleteProject(project.id);
      await onProjectDeleted();
    } catch (err) {
      setActionFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : "Loyihani o'chirishda xatolik.",
      });
      setActionBusy(false);
    }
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
            <span>{project.isSimulator ? 'Ichki Simulyator' : 'Tashqi API'}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-300">{project.apiBaseUrl}</span>
            {latencyMs !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span>{latencyMs} ms</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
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
                disabled={actionBusy}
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

      {telemetryError && (
        <div className="flex items-start gap-2.5 px-4 py-3.5 rounded-md bg-red-950/35 border border-red-900/60 text-xs text-red-200">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{telemetryError}</span>
        </div>
      )}

      {/* SECTION 1: READ_ONLY Telemetry & Logs */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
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
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5">
                <div className="text-xs text-slate-400">Kunlik so'rovlar</div>
                <div className="text-2xl font-semibold text-slate-100 font-mono-tabular">
                  {telemetry.requestsToday.toLocaleString('uz-UZ')}
                </div>
              </div>
              <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5">
                <div className="text-xs text-slate-400">Faol foydalanuvchilar</div>
                <div className="text-2xl font-semibold text-slate-100 font-mono-tabular">
                  {telemetry.activeUsers.toLocaleString('uz-UZ')}
                </div>
              </div>
              <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5">
                <div className="text-xs text-slate-400">Xatolik darajasi</div>
                <div className="text-2xl font-semibold text-slate-100 font-mono-tabular">
                  {telemetry.errorRatePct.toFixed(2)}%
                </div>
              </div>
              <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5">
                <div className="text-xs text-slate-400">Uzluksiz ishlash</div>
                <div className="text-2xl font-semibold text-slate-100 font-mono-tabular">
                  {formatDuration(telemetry.uptimeSeconds)}
                </div>
              </div>
            </div>

            {/* Operational Logs Table */}
            <div className="bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden">
              <div className="px-4 py-3 border-b border-[#1E293B] flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">Tugun operatsion loglari</span>
                <span className="text-xs text-slate-500 font-mono-tabular">{telemetry.logs.length} ta yozuv</span>
              </div>
              {telemetry.logs.length === 0 ? (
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

      {/* SECTION 2: ADMIN_CONTROL Functions */}
      <section className="space-y-4 pt-4 border-t border-[#1E293B]">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-semibold text-slate-100">
            Boshqaruv Markazi (ADMIN_CONTROL)
          </h2>
          <span className="text-xs text-slate-400 font-mono-tabular">
            {project.keys.adminControl.exists
              ? `Kalit: ${project.keys.adminControl.fingerprint} · ${project.keys.adminControl.isActive ? 'Faol' : 'Bloklangan'}`
              : 'ADMIN_CONTROL kaliti yo‘q'}
          </span>
        </div>

        {!hasActiveAdminKey ? (
          <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="text-sm font-medium text-slate-200">
                  {killSwitchActive
                    ? 'Kill Switch faol — boshqaruv funksiyalari qulflangan'
                    : 'Faqat READ_ONLY ruxsati mavjud'}
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {killSwitchActive
                    ? "Aloqani tiklash uchun yuqori paneldagi Kill Switch tugmasidan foydalaning."
                    : "Botni to'xtatish, xabar yuborish va sozlamalarni o'zgartirish uchun ADMIN_CONTROL darajasidagi API kalitni qo'shing yoki faollashtiring."}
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
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Service Power + Config */}
            <div className="space-y-6">
              <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-5 flex items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-medium text-slate-100">Xizmat holati</div>
                  <div className="text-xs text-slate-400">
                    Joriy holat:{' '}
                    <span className={telemetry?.running ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
                      {telemetry?.running ? 'Ishlamoqda' : "To'xtatilgan"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={actionBusy || !telemetry}
                  onClick={handleToggleRunning}
                  className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    telemetry?.running
                      ? 'bg-red-600 hover:bg-red-500 text-white'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  <span>{telemetry?.running ? "To'xtatish" : 'Ishga tushirish'}</span>
                </button>
              </div>

              <form onSubmit={handleSaveSettings} className="bg-[#131B29] border border-[#1E293B] rounded-lg p-5 space-y-4">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                  <Settings className="w-4 h-4 text-slate-400" />
                  <span>Tugun konfiguratsiyasi</span>
                </div>

                <label className="flex items-center justify-between py-2 border-b border-[#1E293B] cursor-pointer">
                  <span className="text-xs text-slate-300">Texnik xizmat rejimi (Maintenance Mode)</span>
                  <input
                    type="checkbox"
                    checked={maintenanceMode}
                    onChange={(e) => setMaintenanceMode(e.target.checked)}
                    className="rounded border-slate-700 bg-[#0B0F17] text-blue-600"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">Rate Limit (so'rov/daq)</label>
                    <input
                      type="number"
                      min={10}
                      max={10000}
                      value={rateLimitPerMin}
                      onChange={(e) => setRateLimitPerMin(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] rounded-md text-xs font-mono-tabular text-slate-100"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-xs text-slate-400">Transport rejimi</label>
                    <select
                      value={transportMode}
                      onChange={(e) => setTransportMode(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] rounded-md text-xs font-mono-tabular text-slate-100"
                    >
                      <option value="webhook">webhook</option>
                      <option value="polling">polling</option>
                      <option value="edge-cache">edge-cache</option>
                      <option value="origin-direct">origin-direct</option>
                    </select>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={actionBusy}
                  className="w-full py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  Sozlamalarni saqlash
                </button>
              </form>
            </div>

            {/* Broadcast Dispatcher */}
            <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-5 flex flex-col justify-between space-y-4">
              <form onSubmit={handleSendBroadcast} className="space-y-4">
                <div className="flex items-center gap-2 text-sm font-medium text-slate-100">
                  <Send className="w-4 h-4 text-slate-400" />
                  <span>Tezkor xabar / buyruq yuborish</span>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-400">Qabul qiluvchi (kanal, chat ID yoki banner)</label>
                  <input
                    type="text"
                    required
                    value={broadcastTarget}
                    onChange={(e) => setBroadcastTarget(e.target.value)}
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] rounded-md text-xs font-mono-tabular text-slate-100"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs text-slate-400">Xabar matni</label>
                  <textarea
                    rows={3}
                    required
                    value={broadcastMessage}
                    onChange={(e) => setBroadcastMessage(e.target.value)}
                    placeholder="Foydalanuvchilarga yuboriladigan xabar yoki tizim e'loni..."
                    className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] rounded-md text-xs text-slate-100 resize-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={actionBusy}
                  className="inline-flex items-center justify-center gap-2 w-full py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Yuborish</span>
                </button>
              </form>

              {telemetry && telemetry.messagesSent.length > 0 && (
                <div className="pt-3 border-t border-[#1E293B] space-y-2">
                  <div className="text-xs font-medium text-slate-400">So'nggi yuborilgan xabarlar</div>
                  <div className="space-y-1.5 max-h-28 overflow-y-auto">
                    {telemetry.messagesSent.slice(0, 4).map((m) => (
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
            </div>
          </div>
        )}
      </section>

      {/* SECTION 3: Encrypted Key Vault Management */}
      <section className="space-y-4 pt-4 border-t border-[#1E293B]">
        <div className="flex items-center justify-between">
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
                      disabled={actionBusy || killSwitchActive}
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
          <form onSubmit={handleRotateKey} className="bg-[#131B29] border border-blue-500/40 rounded-lg p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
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
                disabled={actionBusy}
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
