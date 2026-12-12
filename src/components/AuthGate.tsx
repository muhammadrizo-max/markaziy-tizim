import { useState, type FormEvent } from 'react';
import { ShieldCheck, KeyRound, Smartphone, Lock, Copy, Check, ArrowRight, AlertTriangle } from 'lucide-react';
import { api, ApiError } from '../lib/api';

interface AuthGateProps {
  setupRequired: boolean;
  preAuthPending: boolean;
  pendingUsername: string | null;
  clientIp: string;
  onAuthenticated: () => void;
}

export function AuthGate({
  setupRequired,
  preAuthPending,
  pendingUsername,
  clientIp,
  onAuthenticated,
}: AuthGateProps) {
  // Setup wizard state
  const [setupStep, setSetupStep] = useState<'credentials' | 'totp'>('credentials');
  const [username, setUsername] = useState(pendingUsername || 'visioncore_admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [whitelistCurrentIp, setWhitelistCurrentIp] = useState(true);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [manualSecret, setManualSecret] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Login + 2FA state
  const [loginStep, setLoginStep] = useState<'password' | '2fa'>(preAuthPending ? '2fa' : 'password');
  const [totpCode, setTotpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleInitSetup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username.trim())) {
      setError("Login 3-32 belgidan iborat (harf, raqam, _ . -) bo'lishi kerak.");
      return;
    }
    if (password.length < 10) {
      setError("Xavfsizlik talabi: parol kamida 10 ta belgidan iborat bo'lishi shart.");
      return;
    }
    if (password !== confirmPassword) {
      setError('Kiritilgan parollar mos kelmadi.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.initSetup(username.trim());
      setQrDataUrl(res.qrDataUrl);
      setManualSecret(res.manualSecret);
      setSetupStep('totp');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'QR kod yaratishda xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteSetup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanCode = totpCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      setError('Google Authenticator ilovasidan 6 xonali kodni kiriting.');
      return;
    }

    setLoading(true);
    try {
      await api.completeSetup({
        username: username.trim(),
        password,
        totpCode: cleanCode,
        whitelistCurrentIp,
      });
      onAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Hisobni faollashtirishda xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('Login va parolni kiriting.');
      return;
    }

    setLoading(true);
    try {
      await api.login(username.trim(), password);
      setTotpCode('');
      setLoginStep('2fa');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Kirishda xatolik yuz berdi.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerify2fa = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanCode = totpCode.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      setError('6 xonali tasdiqlash kodini kiriting.');
      return;
    }

    setLoading(true);
    try {
      await api.verify2fa(cleanCode);
      onAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '2FA tasdiqlashda xatolik.');
    } finally {
      setLoading(false);
    }
  };

  const copyManualSecret = async () => {
    if (!manualSecret) return;
    await navigator.clipboard.writeText(manualSecret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#0B0F17] text-[#F1F5F9] flex flex-col justify-between p-6">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between py-2 border-b border-[#1E293B]">
        <span className="font-display text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
          VisionCore Group
        </span>
        <div className="flex items-center gap-2 text-xs text-slate-400 font-mono-tabular">
          <span>IP: {clientIp}</span>
          <span aria-hidden="true">·</span>
          <span>TLS + HttpOnly JWT</span>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center py-10">
        <div className="w-full max-w-md bg-[#131B29] border border-[#1E293B] rounded-lg p-7 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-blue-400 font-medium">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>
                {setupRequired
                  ? 'Birinchi Kirish Sozlash Ustasi'
                  : loginStep === '2fa'
                  ? 'Ikki Bosqichli Tekshiruv (TOTP)'
                  : 'Yagona Administrator Kirishi'}
              </span>
            </div>
            <h1 className="font-display text-2xl font-semibold text-slate-100">
              {setupRequired
                ? setupStep === 'credentials'
                  ? 'Admin hisobini yarating'
                  : 'Google Authenticator ulash'
                : loginStep === '2fa'
                ? '2FA kodini tasdiqlang'
                : 'Markaziy panelga kirish'}
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              {setupRequired
                ? setupStep === 'credentials'
                  ? "Ushbu panel faqat bitta administrator uchun mo'ljallangan. Parol serverda bcrypt bilan hashlanadi."
                  : 'QR kodni Google Authenticator ilovasida skanerlang va hosil bo‘lgan 6 xonali kodni kiriting.'
                : loginStep === '2fa'
                ? 'Sessiyani ochish uchun Authenticator ilovasidagi joriy 6 xonali kodni kiriting.'
                : 'Login va paroldan so‘ng majburiy Google Authenticator tekshiruvi bajariladi.'}
            </p>
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-md bg-red-950/40 border border-red-900/60 text-red-200 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {setupRequired && setupStep === 'credentials' && (
            <form onSubmit={handleInitSetup} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Administrator logini</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                  className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100 font-mono-tabular"
                  placeholder="visioncore_admin"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Kuchli parol (kamida 10 belgi)</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100"
                  placeholder="••••••••••••"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Parolni tasdiqlang</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100"
                  placeholder="••••••••••••"
                />
              </div>

              <label className="flex items-start gap-2.5 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={whitelistCurrentIp}
                  onChange={(e) => setWhitelistCurrentIp(e.target.checked)}
                  className="mt-0.5 rounded border-slate-700 bg-[#0B0F17] text-blue-600 focus:ring-blue-500"
                />
                <span className="text-xs text-slate-400 leading-relaxed">
                  Joriy IP manzilni (<span className="font-mono-tabular text-slate-200">{clientIp}</span>) IP Whitelist himoyasiga avtomatik qo'shish
                </span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <span>{loading ? 'Tayyorlanmoqda...' : '2FA QR kodini yaratish'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          )}

          {setupRequired && setupStep === 'totp' && (
            <form onSubmit={handleCompleteSetup} className="space-y-5">
              <div className="flex flex-col items-center p-4 bg-[#0B0F17] border border-[#1E293B] rounded-md space-y-3">
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt="Google Authenticator 2FA QR kodi"
                    referrerPolicy="no-referrer"
                    className="w-44 h-44 rounded border border-[#1E293B]"
                  />
                )}
                <div className="w-full space-y-1">
                  <div className="text-xs text-slate-400 text-center">Qo'lda kiritish uchun maxfiy kalit</div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-[#131B29] border border-[#1E293B] rounded text-xs font-mono-tabular text-slate-200">
                    <span className="truncate">{manualSecret}</span>
                    <button
                      type="button"
                      onClick={copyManualSecret}
                      className="inline-flex items-center gap-1 text-blue-400 hover:text-blue-300 shrink-0"
                    >
                      {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedSecret ? 'Nusxalandi' : 'Nusxa'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">6 xonali Authenticator kodi</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
                  className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-center text-lg tracking-[0.35em] font-mono-tabular text-slate-100"
                  placeholder="000000"
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSetupStep('credentials')}
                  className="px-4 py-2.5 bg-[#0B0F17] hover:bg-slate-900 border border-[#1E293B] text-slate-300 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  Orqaga
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Lock className="w-4 h-4" />
                  <span>{loading ? 'Faollashtirilmoqda...' : 'Tasdiqlash va Kirish'}</span>
                </button>
              </div>
            </form>
          )}

          {!setupRequired && loginStep === 'password' && (
            <form onSubmit={handlePasswordLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Administrator logini</label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="username"
                  required
                  className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100 font-mono-tabular"
                  placeholder="visioncore_admin"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Parol</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  className="w-full px-3.5 py-2.5 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-sm text-slate-100"
                  placeholder="••••••••••••"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <KeyRound className="w-4 h-4" />
                <span>{loading ? 'Tekshirilmoqda...' : 'Davom etish (2FA bosqichi)'}</span>
              </button>
            </form>
          )}

          {!setupRequired && loginStep === '2fa' && (
            <form onSubmit={handleVerify2fa} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">Google Authenticator 6 xonali kodi</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoFocus
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  required
                  className="w-full px-3.5 py-3 bg-[#0B0F17] border border-[#1E293B] focus:border-blue-500 focus:outline-none rounded-md text-center text-xl tracking-[0.4em] font-mono-tabular text-slate-100"
                  placeholder="000000"
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setLoginStep('password');
                    setError(null);
                  }}
                  className="px-4 py-2.5 bg-[#0B0F17] hover:bg-slate-900 border border-[#1E293B] text-slate-300 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  Orqaga
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>{loading ? 'Tasdiqlanmoqda...' : 'Panelni ochish'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto py-3 border-t border-[#1E293B] flex items-center justify-between text-xs text-slate-500">
        <span>VisionCore Group Xavfsizlik Shlyuzi</span>
        <span>AES-256-GCM · TOTP RFC 6238</span>
      </footer>
    </div>
  );
}
