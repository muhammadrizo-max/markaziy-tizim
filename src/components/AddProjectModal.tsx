import { useState, type FormEvent } from 'react';
import { X, Plus, Sparkles, AlertTriangle } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { ProjectType } from '../types';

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

export function AddProjectModal({ open, onClose, onCreated }: AddProjectModalProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<ProjectType>('telegram_bot');
  const [isSimulator, setIsSimulator] = useState(true);
  const [apiBaseUrl, setApiBaseUrl] = useState('https://api.example.com/visioncore');
  const [readOnlyKey, setReadOnlyKey] = useState(() => generateSecureToken('vc_ro'));
  const [adminControlKey, setAdminControlKey] = useState(() => generateSecureToken('vc_adm'));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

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
      });
      setName('');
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
      <div className="w-full max-w-lg bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1E293B]">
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

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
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
                onChange={(e) => setType(e.target.value as ProjectType)}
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
                onClick={() => setIsSimulator(true)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  isSimulator ? 'bg-[#1E293B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Ichki Sinov Tuguni
              </button>
              <button
                type="button"
                onClick={() => setIsSimulator(false)}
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
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder="https://bot-api.visioncore.uz/v1"
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm font-mono-tabular text-slate-100"
              />
              <p className="text-xs text-slate-500">
                SSRF himoyasi faqat ommaviy HTTP/HTTPS manzillarga ruxsat beradi.
              </p>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">READ_ONLY API kaliti (Statistika va loglar)</label>
              <button
                type="button"
                onClick={() => setReadOnlyKey(generateSecureToken('vc_ro'))}
                className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
              >
                <Sparkles className="w-3 h-3" />
                <span>Generatsiya</span>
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
              <label className="text-xs font-medium text-slate-300">ADMIN_CONTROL API kaliti (Ixtiyoriy — boshqaruv uchun)</label>
              <button
                type="button"
                onClick={() => setAdminControlKey(generateSecureToken('vc_adm'))}
                className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
              >
                <Sparkles className="w-3 h-3" />
                <span>Generatsiya</span>
              </button>
            </div>
            <input
              type="text"
              value={adminControlKey}
              onChange={(e) => setAdminControlKey(e.target.value)}
              placeholder="Bo'sh qoldirilsa faqat READ_ONLY ulanadi"
              className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100"
            />
            <p className="text-xs text-slate-500">
              Barcha kalitlar server bazasiga AES-256-GCM algoritmi bilan shifrlab saqlanadi.
            </p>
          </div>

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
