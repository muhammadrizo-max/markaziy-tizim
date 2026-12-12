import { useEffect, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { AuditLogItem } from '../types';

export function AuditLogsPanel() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'INFO' | 'WARN' | 'CRITICAL'>('ALL');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = async (sev = severityFilter) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAuditLogs(sev, 150);
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Audit loglarni yuklashda xatolik.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLogs(severityFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [severityFilter]);

  const filteredLogs = logs.filter((log) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      log.action.toLowerCase().includes(q) ||
      log.actor_ip.toLowerCase().includes(q) ||
      log.metadata_json.toLowerCase().includes(q)
    );
  });

  const formatTimestamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleString('uz-UZ', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-[#1E293B]">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-slate-100">Xavfsizlik Audit Loglari</h1>
          <p className="text-sm text-slate-400">
            Tizimga kirishlar, kalit operatsiyalari, bloklashlar va boshqaruv buyruqlarining o'zgarmas jurnali.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadLogs(severityFilter)}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#131B29] hover:bg-[#182234] border border-[#1E293B] rounded-md whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Yangilash</span>
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#131B29] border border-[#1E293B] rounded-md w-fit">
          {(['ALL', 'INFO', 'WARN', 'CRITICAL'] as const).map((sev) => (
            <button
              key={sev}
              type="button"
              onClick={() => setSeverityFilter(sev)}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                severityFilter === sev
                  ? 'bg-[#1E293B] text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {sev === 'ALL' ? 'Barchasi' : sev}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Harakat, IP yoki tafsilot bo'yicha qidirish..."
            className="w-full pl-9 pr-3 py-2 bg-[#131B29] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-xs text-slate-100"
          />
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-md bg-red-950/40 border border-red-900/60 text-xs text-red-200">{error}</div>
      )}

      <div className="bg-[#131B29] border border-[#1E293B] rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E293B] text-xs text-slate-400 font-medium">
                <th className="py-3 px-4">Vaqt</th>
                <th className="py-3 px-4">Daraja</th>
                <th className="py-3 px-4">Harakat</th>
                <th className="py-3 px-4">Holat</th>
                <th className="py-3 px-4">Manba IP</th>
                <th className="py-3 px-4">Tafsilotlar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B] text-xs">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Audit yozuvlari yuklanmoqda...
                  </td>
                </tr>
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    Tanlangan filtr bo'yicha audit yozuvlari topilmadi.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-[#182234]/50 transition-colors">
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-400 whitespace-nowrap">
                      {formatTimestamp(log.created_at)}
                    </td>
                    <td className="py-2.5 px-4 font-mono-tabular whitespace-nowrap">
                      <span
                        className={
                          log.severity === 'CRITICAL'
                            ? 'text-red-400 font-semibold'
                            : log.severity === 'WARN'
                            ? 'text-amber-400 font-medium'
                            : 'text-slate-300'
                        }
                      >
                        {log.severity}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-100 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-4 font-mono-tabular whitespace-nowrap">
                      <span
                        className={
                          log.status === 'SUCCESS'
                            ? 'text-emerald-400'
                            : log.status === 'DENIED'
                            ? 'text-red-400'
                            : 'text-amber-400'
                        }
                      >
                        {log.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-300 whitespace-nowrap">
                      {log.actor_ip}
                    </td>
                    <td className="py-2.5 px-4 font-mono-tabular text-slate-400 max-w-xs truncate">
                      {log.metadata_json === '{}' ? '—' : log.metadata_json}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
