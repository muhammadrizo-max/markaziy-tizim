import { useState, type FormEvent } from 'react';
import {
  X,
  Plus,
  Sparkles,
  AlertTriangle,
  FileJson,
  CheckCircle2,
  Copy,
  Check,
  FlaskConical,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { ProjectManifest, ProjectType } from '../types';

interface AddProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (projectId: number) => void;
}

function generateSecureToken(prefix: string): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

function getSampleManifestTemplate(type: ProjectType): ProjectManifest {
  if (type === 'website' || type === 'web_app') {
    return {
      version: '1.0',
      actions: [
        {
          id: 'traffic_summary',
          type: 'button',
          label: 'Trafik va kesh tahlili',
          description: 'So‘nggi 24 soatlik statistikani yuklash',
          endpoint: '/analytics/summary',
          method: 'GET',
          scope: 'READ_ONLY',
          variant: 'default',
        },
        {
          id: 'service_toggle',
          type: 'toggle',
          label: 'Veb-tugun faolligi',
          endpoint: '/control/toggle',
          method: 'POST',
          scope: 'ADMIN_CONTROL',
          stateKey: 'running',
        },
        {
          id: 'clear_cache',
          type: 'button',
          label: 'Edge keshni tozalash',
          endpoint: '/control/clear-cache',
          method: 'POST',
          scope: 'ADMIN_CONTROL',
          confirmText: 'Barcha CDN keshlari tozalansinmi?',
          variant: 'danger',
        },
        {
          id: 'gateway_settings',
          type: 'form',
          label: 'Shlyuz konfiguratsiyasi',
          endpoint: '/control/settings',
          method: 'PATCH',
          scope: 'ADMIN_CONTROL',
          fields: [
            { name: 'maintenanceMode', label: 'Texnik rejim', type: 'boolean', defaultValue: false },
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
        description: 'Faol chatlar va javob tezligi tahlili',
        endpoint: '/analytics/summary',
        method: 'GET',
        scope: 'READ_ONLY',
        variant: 'default',
      },
      {
        id: 'bot_power_toggle',
        type: 'toggle',
        label: 'Bot ishchi holati',
        endpoint: '/control/toggle',
        method: 'POST',
        scope: 'ADMIN_CONTROL',
        stateKey: 'running',
      },
      {
        id: 'restart_webhook',
        type: 'button',
        label: 'Webhook ulanishini yangilash',
        endpoint: '/control/restart-webhook',
        method: 'POST',
        scope: 'ADMIN_CONTROL',
        confirmText: 'Telegram webhook qayta ulansinmi?',
        variant: 'primary',
      },
      {
        id: 'broadcast_form',
        type: 'form',
        label: 'Kanalga xabar yuborish',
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
            placeholder: '@kanal_nomi',
          },
          {
            name: 'message',
            label: 'Xabar matni',
            type: 'textarea',
            required: true,
            placeholder: 'E’lon matnini kiriting...',
          },
        ],
      },
    ],
  };
}

export function AddProjectModal({ open, onClose, onCreated }: AddProjectModalProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ProjectType>('telegram_bot');
  const [isSimulator, setIsSimulator] = useState(true);
  const [apiBaseUrl, setApiBaseUrl] = useState('https://api.example.com/visioncore');
  const [readOnlyKey, setReadOnlyKey] = useState(() => generateSecureToken('vc_ro'));
  const [adminControlKey, setAdminControlKey] = useState(() => generateSecureToken('vc_adm'));

  // Manifest preview, editor & test states
  const [showSamplePanel, setShowSamplePanel] = useState(false);
  const [useCustomManifest, setUseCustomManifest] = useState(false);
  const [customManifestText, setCustomManifestText] = useState(() =>
    JSON.stringify(getSampleManifestTemplate('telegram_bot'), null, 2)
  );
  const [copiedSample, setCopiedSample] = useState(false);
  const [testingManifest, setTestingManifest] = useState(false);
  const [testedResult, setTestedResult] = useState<{
    latencyMs: number;
    manifest: ProjectManifest;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleTypeChange = (nextType: ProjectType) => {
    setType(nextType);
    setTestedResult(null);
    if (!useCustomManifest) {
      setCustomManifestText(JSON.stringify(getSampleManifestTemplate(nextType), null, 2));
    }
  };

  const handleCopySample = async () => {
    try {
      await navigator.clipboard.writeText(customManifestText);
      setCopiedSample(true);
      setTimeout(() => setCopiedSample(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleTestManifest = async () => {
    setError(null);
    setTestedResult(null);
    setTestingManifest(true);
    try {
      const res = await api.testManifest({
        isSimulator,
        type,
        apiBaseUrl: isSimulator ? undefined : apiBaseUrl.trim(),
        apiKey: readOnlyKey.trim() || adminControlKey.trim() || undefined,
        customManifest: useCustomManifest ? customManifestText : undefined,
      });
      setTestedResult({
        latencyMs: res.latencyMs,
        manifest: res.manifest,
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Manifestni tekshirishda xatolik yuz berdi.');
    } finally {
      setTestingManifest(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.createProject({
        name: name.trim(),
        type,
        isSimulator,
        apiBaseUrl: isSimulator ? '/sim/custom' : apiBaseUrl.trim(),
        readOnlyKey: readOnlyKey.trim() || undefined,
        adminControlKey: adminControlKey.trim() || undefined,
        manifest: useCustomManifest ? customManifestText : testedResult?.manifest,
      });
      setName('');
      setTestedResult(null);
      onCreated(res.project.id);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Loyihani qo'shishda xatolik yuz berdi.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[92vh] bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1E293B] shrink-0">
          <h2 className="font-display text-lg font-semibold text-slate-100">Yangi loyiha ulash</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded transition-colors"
            aria-label="Yopish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-md bg-red-950/40 border border-red-900/60 text-red-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Loyiha nomi</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Masalan: VisionCore Sales Bot"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Loyiha turi</label>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as ProjectType)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100"
              >
                <option value="telegram_bot">Telegram Bot</option>
                <option value="web_app">Web Ilova</option>
                <option value="website">Veb-Sayt</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">Ulanish rejimi</label>
            <div className="grid grid-cols-2 gap-2 p-1 bg-[#0B0F17] border border-[#1E293B] rounded-md">
              <button
                type="button"
                onClick={() => {
                  setIsSimulator(true);
                  setTestedResult(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  isSimulator ? 'bg-[#1E293B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Ichki Sinov Tuguni
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsSimulator(false);
                  setTestedResult(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  !isSimulator ? 'bg-[#1E293B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Tashqi HTTPS API
              </button>
            </div>
          </div>

          {!isSimulator && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Tashqi API URL manzili</label>
              <input
                type="url"
                required={!isSimulator}
                value={apiBaseUrl}
                onChange={(e) => {
                  setApiBaseUrl(e.target.value);
                  setTestedResult(null);
                }}
                placeholder="https://bot-api.visioncore.uz/v1"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm font-mono-tabular text-slate-100"
              />
              <p className="text-xs text-slate-500">
                Ulanishda /status yoki /manifest endpointidan JSON manifest avtomatik o'qiladi (SSRF tekshiruvi faol).
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-300">READ_ONLY kaliti</label>
                <button
                  type="button"
                  onClick={() => setReadOnlyKey(generateSecureToken('vc_ro'))}
                  className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Yaratish</span>
                </button>
              </div>
              <input
                type="text"
                value={readOnlyKey}
                onChange={(e) => setReadOnlyKey(e.target.value)}
                placeholder="vc_ro_..."
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-300">ADMIN_CONTROL kaliti (ixtiyoriy)</label>
                <button
                  type="button"
                  onClick={() => setAdminControlKey(generateSecureToken('vc_adm'))}
                  className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Yaratish</span>
                </button>
              </div>
              <input
                type="text"
                value={adminControlKey}
                onChange={(e) => setAdminControlKey(e.target.value)}
                placeholder="Bo'sh qoldirilsa READ_ONLY"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100"
              />
            </div>
          </div>

          {/* Manifest Test & JSON Sample Bar */}
          <div className="pt-2 border-t border-[#1E293B] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowSamplePanel((prev) => !prev)}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-[#0B0F17] border border-[#1E293B] rounded-md transition-colors whitespace-nowrap"
              >
                <FileJson className="w-3.5 h-3.5 text-blue-400" />
                <span>Manifest JSON namunasi</span>
                {showSamplePanel ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                disabled={testingManifest}
                onClick={() => void handleTestManifest()}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium text-blue-300 hover:text-white bg-blue-950/40 hover:bg-blue-900/50 border border-blue-800/60 rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                <span>{testingManifest ? 'Tekshirilmoqda...' : 'Manifestni test qilish'}</span>
              </button>
            </div>

            {showSamplePanel && (
              <div className="bg-[#0B0F17] border border-[#1E293B] rounded-md p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useCustomManifest}
                      onChange={(e) => {
                        setUseCustomManifest(e.target.checked);
                        setTestedResult(null);
                      }}
                      className="rounded border-slate-700 bg-[#131B29] text-blue-600"
                    />
                    <span>Ushbu JSON manifestni loyiha uchun qo‘llash</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCustomManifestText(JSON.stringify(getSampleManifestTemplate(type), null, 2));
                        setTestedResult(null);
                      }}
                      className="px-2.5 py-1 text-[11px] font-medium text-slate-400 hover:text-slate-200 border border-[#1E293B] rounded"
                    >
                      Namuna tiklash
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopySample()}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white bg-[#131B29] border border-[#1E293B] rounded"
                    >
                      {copiedSample ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedSample ? 'Nusxalandi' : 'Nusxa olish'}</span>
                    </button>
                  </div>
                </div>

                <textarea
                  rows={8}
                  value={customManifestText}
                  onChange={(e) => {
                    setCustomManifestText(e.target.value);
                    if (useCustomManifest) setTestedResult(null);
                  }}
                  spellCheck={false}
                  className="w-full p-2.5 bg-[#131B29] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded text-[11px] font-mono-tabular text-slate-200 resize-y"
                />
                <p className="text-[11px] text-slate-500">
                  Har bir amal: type (button | toggle | form), scope (READ_ONLY | ADMIN_CONTROL), endpoint (/...) va fields maydonlaridan iborat.
                </p>
              </div>
            )}

            {testedResult && (
              <div className="bg-emerald-950/25 border border-emerald-900/50 rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 text-emerald-300 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Manifest tasdiqlandi · {testedResult.manifest.actions.length} ta amal</span>
                  </div>
                  <span className="font-mono-tabular text-emerald-400">{testedResult.latencyMs} ms</span>
                </div>
                <div className="divide-y divide-emerald-900/30 text-[11px]">
                  {testedResult.manifest.actions.map((a) => (
                    <div key={a.id} className="py-1.5 flex items-center justify-between gap-3">
                      <span className="text-slate-200 truncate">{a.label}</span>
                      <span className="font-mono-tabular text-slate-400 shrink-0">
                        {a.type} · {a.scope} · {a.method} {a.endpoint}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          <p className="text-xs text-slate-500">
            Barcha API kalitlar server bazasiga AES-256-GCM algoritmi bilan shifrlab saqlanadi.
          </p>

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#1E293B]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-300 hover:text-white bg-[#0B0F17] border border-[#1E293B] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{loading ? 'Shifrlanmoqda...' : 'Saqlash va Ulash'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
