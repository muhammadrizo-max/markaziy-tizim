import { useState, type FormEvent } from 'react';
import { ShieldOff, ShieldCheck, X, AlertTriangle } from 'lucide-react';
import { api, ApiError } from '../lib/api';

interface KillSwitchModalProps {
  open: boolean;
  killSwitchActive: boolean;
  activeReason: string | null;
  onClose: () => void;
  onChanged: () => void;
}

export function KillSwitchModal({
  open,
  killSwitchActive,
  activeReason,
  onClose,
  onChanged,
}: KillSwitchModalProps) {
  const [reason, setReason] = useState('Ruxsatsiz faollik yoki xavfsizlik shubhasi');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleActivate = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.activateKillSwitch(reason.trim() || 'Admin favqulodda izolatsiyasi');
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kill Switch ishga tushmadi.');
    } finally {
      setLoading(false);
    }
  };

  const handleRestore = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.restoreKillSwitch(password, totpCode.replace(/\s+/g, ''));
      setPassword('');
      setTotpCode('');
      onChanged();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Tizimni tiklab bo'lmadi.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#1E293B]">
          <div className="flex items-center gap-2.5">
            {killSwitchActive ? (
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
            ) : (
              <ShieldOff className="w-5 h-5 text-red-400" />
            )}
            <h2 className="font-display text-lg font-semibold text-slate-100">
              {killSwitchActive ? 'Tizim Aloqasini Tiklash' : 'Favqulodda Kill Switch'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-100 rounded transition-colors"
            aria-label="Yopish"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {!killSwitchActive ? (
          <form onSubmit={handleActivate} className="p-6 space-y-4">
            <div className="p-3.5 rounded-md bg-red-950/35 border border-red-900/50 text-xs text-red-200 leading-relaxed space-y-1.5">
              <p className="font-semibold text-red-300">Diqqat: Global Izolatsiya Mexanizmi</p>
              <p>
                Ushbu amalni tasdiqlasangiz, barcha ulangan Telegram botlar va veb-saytlar bilan API aloqasi zudlik bilan uziladi, barcha saqlangan kalitlar bloklanadi va hodisa CRITICAL darajada Audit Logga yoziladi.
              </p>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded bg-red-950/50 border border-red-900 text-xs text-red-200">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Bloklash sababi (Audit log uchun)</label>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-red-500 focus:outline-none rounded-md text-sm text-slate-100"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-300 bg-[#0B0F17] border border-[#1E293B] rounded-md whitespace-nowrap shrink-0"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {loading ? 'Uzilmoqda...' : 'Barcha aloqani uzish'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleRestore} className="p-6 space-y-4">
            <div className="p-3.5 rounded-md bg-[#0B0F17] border border-[#1E293B] text-xs text-slate-300 space-y-1">
              <div className="text-slate-400">Joriy bloklash sababi:</div>
              <div className="font-medium text-red-300">{activeReason || 'Favqulodda izolatsiya faol'}</div>
            </div>

            {error && (
              <div className="flex items-start gap-2 p-3 rounded bg-red-950/50 border border-red-900 text-xs text-red-200">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-400" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Administrator paroli</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100"
                placeholder="••••••••••••"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">Google Authenticator 6 xonali kodi</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-center text-base tracking-[0.35em] font-mono-tabular text-slate-100"
                placeholder="000000"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-300 bg-[#0B0F17] border border-[#1E293B] rounded-md whitespace-nowrap shrink-0"
              >
                Bekor qilish
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {loading ? 'Tiklanmoqda...' : 'Kalitlarni faollashtirish'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
