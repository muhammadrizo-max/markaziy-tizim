import { useEffect, useState, type FormEvent } from 'react';
import { Shield, Plus, Trash2, Cloud, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  auth,
  fetchCloudSyncedProjectsCount,
  signInCloudSync,
  signOutCloudSync,
  syncProjectsSnapshotToCloud,
} from '../lib/firebase';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type { AuditLogItem, IpWhitelistEntry, ProjectItem, SecurityState } from '../types';

interface SecurityPanelProps {
  securityState: SecurityState;
  projects: ProjectItem[];
  onRefreshState: () => Promise<void>;
}

export function SecurityPanel({ securityState, projects, onRefreshState }: SecurityPanelProps) {
  const [entries, setEntries] = useState<IpWhitelistEntry[]>([]);
  const [whitelistEnforced, setWhitelistEnforced] = useState(securityState.whitelistEnforced);
  const [currentIp, setCurrentIp] = useState('');
  const [ipInput, setIpInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Optional Firebase Cloud Sync state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(auth.currentUser);
  const [cloudCount, setCloudCount] = useState<number | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);

  const loadWhitelist = async () => {
    setLoading(true);
    try {
      const res = await api.getWhitelist();
      setEntries(res.entries);
      setWhitelistEnforced(res.whitelistEnforced);
      setCurrentIp(res.currentIp);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : "IP Whitelist ma'lumotlarini yuklab bo'lmadi.",
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWhitelist();
    const unsub = onAuthStateChanged(auth, async (u) => {
      setFirebaseUser(u);
      if (u) {
        try {
          const count = await fetchCloudSyncedProjectsCount();
          setCloudCount(count);
        } catch {
          setCloudCount(null);
        }
      } else {
        setCloudCount(null);
      }
    });
    return unsub;
  }, []);

  const handleAddIp = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await api.addWhitelistEntry(ipInput.trim(), labelInput.trim() || 'Admin Qurilma');
      setIpInput('');
      setLabelInput('');
      setFeedback({ kind: 'ok', text: "IP manzil Whitelist ro'yxatiga qo'shildi." });
      await loadWhitelist();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : "IP manzilni qo'shishda xatolik.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleEnforce = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.toggleWhitelistEnforce(!whitelistEnforced);
      setWhitelistEnforced(res.whitelistEnforced);
      await onRefreshState();
      setFeedback({
        kind: 'ok',
        text: res.whitelistEnforced
          ? 'Qat’iy IP Whitelist filtri yoqildi.'
          : "IP Whitelist filtri o'chirildi.",
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : 'Rejimni o‘zgartirishda xatolik.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteIp = async (id: number) => {
    setBusy(true);
    setFeedback(null);
    try {
      await api.deleteWhitelistEntry(id);
      await loadWhitelist();
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof ApiError ? err.message : "IP manzilni o'chirishda xatolik.",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCloudSync = async () => {
    setCloudBusy(true);
    setFeedback(null);
    try {
      if (!auth.currentUser) {
        await signInCloudSync();
      }
      const logsRes = await api.listAuditLogs('ALL', 10);
      const logs: AuditLogItem[] = logsRes.logs;
      await syncProjectsSnapshotToCloud(projects, logs);
      const count = await fetchCloudSyncedProjectsCount();
      setCloudCount(count);
      setFeedback({
        kind: 'ok',
        text: 'Loyihalar katalogi (kalitlarsiz) va oxirgi audit yozuvlari Firebase bulutiga sinxronlandi.',
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Bulutli sinxronlashda xatolik yuz berdi.',
      });
    } finally {
      setCloudBusy(false);
    }
  };

  return (
    <div className="space-y-8">
      <div className="pb-6 border-b border-[#1E293B] space-y-1.5">
        <h1 className="font-display text-2xl font-semibold text-slate-100">Xavfsizlik va IP Whitelist</h1>
        <p className="text-sm text-slate-400">
          Tarmoq kirish nazorati, kriptografik kalit muhiti va zaxira bulutli sinxronizatsiya.
        </p>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2.5 px-4 py-3 rounded-md border text-xs ${
            feedback.kind === 'ok'
              ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-200'
              : 'bg-red-950/40 border-red-900/60 text-red-200'
          }`}
        >
          {feedback.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Master Encryption & Storage Posture */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5">
          <div className="text-xs text-slate-400">Shifrlash algoritmi</div>
          <div className="text-sm font-semibold text-slate-100 font-mono-tabular">AES-256-GCM</div>
          <div className="text-xs text-slate-500">
            {securityState.usingEnvMasterKey
              ? 'MASTER_ENCRYPTION_KEY muhitdan faol'
              : "Preview kaliti faol (deploy uchun MASTER_ENCRYPTION_KEY qo'shing)"}
          </div>
        </div>
        <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5">
          <div className="text-xs text-slate-400">Sessiya himoyasi</div>
          <div className="text-sm font-semibold text-slate-100 font-mono-tabular">HttpOnly JWT + TOTP</div>
          <div className="text-xs text-slate-500">15 daq Access · 7 kun Refresh rotatsiyasi</div>
        </div>
        <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 space-y-1.5">
          <div className="text-xs text-slate-400">Joriy ulanish IP manzili</div>
          <div className="text-sm font-semibold text-slate-100 font-mono-tabular">{currentIp || '...'}</div>
          <div className="text-xs text-slate-500">
            Baza dvigateli: {securityState.dbEngine === 'postgresql' ? 'PostgreSQL' : 'SQLite Vault'}
          </div>
        </div>
      </div>

      {/* IP Whitelist Section */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-blue-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">IP Whitelist Nazorati</h2>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleToggleEnforce}
            className={`px-3.5 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              whitelistEnforced
                ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300 hover:bg-emerald-950/60'
                : 'bg-[#131B29] border-[#1E293B] text-slate-300 hover:text-white'
            }`}
          >
            {whitelistEnforced ? 'Whitelist himoyasi: YOQILGAN' : "Whitelist himoyasi: O'CHIRILGAN"}
          </button>
        </div>

        <form onSubmit={handleAddIp} className="bg-[#131B29] border border-[#1E293B] rounded-lg p-4 flex flex-col md:flex-row gap-3">
          <input
            type="text"
            required
            value={ipInput}
            onChange={(e) => setIpInput(e.target.value)}
            placeholder="IPv4 / CIDR (masalan: 203.0.113.5 yoki 10.0.0.0/24)"
            className="flex-1 px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs font-mono-tabular text-slate-100"
          />
          <input
            type="text"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="Qurilma nomi (masalan: Ofis VPN)"
            className="md:w-56 px-3 py-2 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs text-slate-100"
          />
          <div className="flex items-center gap-2 shrink-0">
            {currentIp && (
              <button
                type="button"
                onClick={() => {
                  setIpInput(currentIp);
                  if (!labelInput) setLabelInput('Joriy Admin IP');
                }}
                className="px-3 py-2 text-xs font-medium text-slate-300 bg-[#0B0F17] border border-[#1E293B] hover:border-slate-600 rounded-md whitespace-nowrap shrink-0"
              >
                Joriy IP
              </button>
            )}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Qo'shish</span>
            </button>
          </div>
        </form>

        <div className="bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden">
          {loading ? (
            <div className="p-6 text-xs text-slate-500">Yuklanmoqda...</div>
          ) : entries.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              Ruxsat etilgan IP manzillar ro'yxati bo'sh.
            </div>
          ) : (
            <div className="divide-y divide-[#1E293B]">
              {entries.map((entry) => (
                <div key={entry.id} className="px-4 py-3 flex items-center justify-between gap-4 text-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono-tabular font-medium text-slate-100">{entry.ip_or_cidr}</span>
                    <span className="text-slate-500">·</span>
                    <span className="text-slate-400 truncate">{entry.label}</span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteIp(entry.id)}
                    className="p-1.5 text-slate-500 hover:text-red-400 rounded transition-colors shrink-0"
                    aria-label="O'chirish"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Optional Firebase Cloud Backup Section */}
      <section className="space-y-3 pt-4 border-t border-[#1E293B]">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-blue-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Bulutli Zaxira Sinxronlash (Firestore)
            </h2>
          </div>
          {firebaseUser && (
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span>{firebaseUser.email}</span>
              <button
                type="button"
                onClick={() => void signOutCloudSync()}
                className="text-slate-400 hover:text-slate-200 underline"
              >
                Uzish
              </button>
            </div>
          )}
        </div>

        <div className="bg-[#131B29] border border-[#1E293B] rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <div className="text-sm font-medium text-slate-200">
              Loyihalar katalogi va Audit loglarni bulutga zaxiralash
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Bulutga faqat loyiha nomlari, URL va audit hodisalari yuboriladi — shifrlangan API kalitlar faqat server omborida qoladi.
              {cloudCount !== null && ` Bulutdagi loyihalar: ${cloudCount} ta.`}
            </p>
          </div>
          <button
            type="button"
            disabled={cloudBusy}
            onClick={() => void handleCloudSync()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>{cloudBusy ? 'Sinxronlanmoqda...' : firebaseUser ? 'Hozir sinxronlash' : 'Google orqali sinxronlash'}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
