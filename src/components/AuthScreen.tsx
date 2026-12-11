import React, { useEffect, useState } from 'react';
import {
  Bird,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  Mail,
  Moon,
  Radar,
  Server,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { PWAInstallButton } from './PWAComponents';

interface AuthScreenProps {
  darkMode: boolean;
  onToggleDark: (dark: boolean) => void;
}

export function AuthScreen({ darkMode, onToggleDark }: AuthScreenProps) {
  const {
    hasUsers,
    backendMode,
    nodeRedUrl,
    connectNodeRed,
    disconnectNodeRed,
    scanNodeRed,
    login,
    register,
  } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const defaultServerUrl =
    typeof window !== 'undefined' && window.location.hostname
      ? `http://${window.location.hostname}:1880`
      : '';
  const [serverOpen, setServerOpen] = useState(false);
  const [serverInput, setServerInput] = useState(nodeRedUrl || defaultServerUrl);
  const [scanningServer, setScanningServer] = useState(false);
  const [connectingServer, setConnectingServer] = useState(false);
  const [foundServers, setFoundServers] = useState<string[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (nodeRedUrl) setServerInput(nodeRedUrl);
  }, [nodeRedUrl]);

  useEffect(() => {
    if (hasUsers === false) {
      setMode('register');
    }
  }, [hasUsers]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'register') {
        await register(name, email, password);
      } else {
        await login(email, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentikasi gagal');
    } finally {
      setSubmitting(false);
    }
  };

  const handleScanServers = async () => {
    setScanningServer(true);
    setServerError(null);
    try {
      const list = await scanNodeRed();
      setFoundServers(list);
      if (list.length === 0) {
        setServerError('Server Node-RED (:1880) belum ditemukan otomatis. Masukkan alamat IP secara manual.');
      }
    } finally {
      setScanningServer(false);
    }
  };

  const handleConnectServer = async (targetUrl: string) => {
    setConnectingServer(true);
    setServerError(null);
    try {
      const ok = await connectNodeRed(targetUrl);
      if (!ok) {
        setServerError('Tidak dapat terhubung ke server tersebut. Pastikan Node-RED aktif di port 1880.');
      } else {
        setServerOpen(false);
      }
    } finally {
      setConnectingServer(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f4f5f0] dark:bg-[#0d0f12] flex flex-col justify-between p-6 transition-colors">
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-white dark:bg-[#181b21] shadow-[0_2px_10px_rgba(0,0,0,0.04)] flex items-center justify-center">
            <Bird className="w-5 h-5 text-yellow-600 dark:text-yellow-400" />
          </div>
          <span className="text-[17px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
            ChickSight
          </span>
        </div>

        <div className="flex items-center gap-2">
          <PWAInstallButton variant="pill" />
          <div className="bg-white dark:bg-[#181b21] rounded-full p-1 shadow-[0_2px_10px_rgba(0,0,0,0.04)] flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => onToggleDark(true)}
              aria-label="Mode Gelap"
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                darkMode
                  ? 'bg-neutral-800 text-yellow-400'
                  : 'text-neutral-500 hover:text-neutral-900'
              }`}
            >
              <Moon className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onToggleDark(false)}
              aria-label="Mode Terang"
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                !darkMode
                  ? 'bg-yellow-400 text-neutral-950'
                  : 'text-neutral-400 hover:text-neutral-100'
              }`}
            >
              <Sun className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="w-full max-w-md mx-auto my-6 space-y-4">
        <PWAInstallButton variant="banner" />
        <div className="bg-white dark:bg-[#181b21] rounded-[28px] p-8 shadow-[0_8px_32px_-8px_rgba(0,0,0,0.06)]">
          <div className="mb-6">
            <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">
              {hasUsers === false
                ? 'Buat Akun Admin Hatchery'
                : mode === 'login'
                  ? 'Masuk Operator DOC'
                  : 'Daftar Akun Operator'}
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 mt-1.5">
              {hasUsers === false
                ? 'Pengguna pertama otomatis menjadi pengelola utama sistem penghitung anak ayam DOC.'
                : 'Pantau hitungan anak ayam DOC di jalur prosotan langsung dari kamera.'}
            </p>
          </div>

          {hasUsers !== false && (
            <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 dark:bg-neutral-800/70 rounded-xl mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'login'
                    ? 'bg-white dark:bg-[#22262e] text-neutral-900 dark:text-neutral-100 shadow-sm'
                    : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                }`}
              >
                Masuk
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#22262e] text-neutral-900 dark:text-neutral-100 shadow-sm'
                    : 'text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
                }`}
              >
                Daftar Operator
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                  Nama Lengkap
                </label>
                <div className="relative">
                  <UserIcon className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Budi Santoso"
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-yellow-400"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                Email Operator
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operator@hatchery.id"
                  className="w-full h-11 pl-10 pr-4 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-yellow-400"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
                Kata Sandi
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimal 8 karakter"
                  className="w-full h-11 pl-10 pr-4 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-yellow-400"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-full bg-[#facc15] hover:bg-[#fde047] disabled:opacity-60 text-neutral-950 font-semibold text-sm shadow-[0_4px_14px_rgba(234,179,8,0.28)] transition-colors cursor-pointer"
            >
              {submitting
                ? 'Memproses...'
                : mode === 'register'
                  ? 'Buat Akun & Masuk'
                  : 'Masuk ke Dashboard'}
            </button>
          </form>

          {/* Node-RED Backend Connection Strip */}
          <div className="mt-6 pt-4 border-t border-neutral-100 dark:border-neutral-800">
            <button
              type="button"
              onClick={() => setServerOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                {backendMode === 'nodered' ? (
                  <CheckCircle2 className="w-4 h-4 text-yellow-600 shrink-0" />
                ) : (
                  <Server className="w-4 h-4 text-neutral-400 shrink-0" />
                )}
                <span className="truncate font-medium">
                  {backendMode === 'nodered'
                    ? `Server Node-RED: ${nodeRedUrl}`
                    : 'Mode Lokal · Hubungkan Server Node-RED'}
                </span>
              </span>
              {serverOpen ? (
                <ChevronUp className="w-4 h-4 shrink-0 text-neutral-400" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0 text-neutral-400" />
              )}
            </button>

            {serverOpen && (
              <div className="mt-3 space-y-2.5 rounded-2xl bg-neutral-50 dark:bg-[#111318] p-3.5 border border-neutral-200/70 dark:border-neutral-800">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={serverInput}
                    onChange={(e) => setServerInput(e.target.value)}
                    placeholder="http://192.168.1.50:1880"
                    className="flex-1 h-9 px-3 rounded-xl bg-white dark:bg-[#181b21] border border-neutral-200 dark:border-neutral-700 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => void handleScanServers()}
                    disabled={scanningServer}
                    title="Pindai Server Node-RED"
                    className="h-9 px-3 rounded-xl bg-neutral-200 dark:bg-neutral-800 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-60"
                  >
                    {scanningServer ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Radar className="w-3.5 h-3.5" />
                    )}
                    <span>Pindai</span>
                  </button>
                </div>

                {foundServers.length > 0 && (
                  <div className="space-y-1">
                    {foundServers.map((url) => (
                      <button
                        key={url}
                        type="button"
                        onClick={() => void handleConnectServer(url)}
                        className="w-full text-left px-3 py-2 rounded-xl bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-300 dark:border-yellow-800 text-xs font-mono text-neutral-900 dark:text-yellow-200 flex items-center justify-between cursor-pointer"
                      >
                        <span>{url}</span>
                        <span className="font-sans font-semibold">Pilih</span>
                      </button>
                    ))}
                  </div>
                )}

                {serverError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">{serverError}</p>
                )}

                <div className="flex items-center justify-between gap-2">
                  {backendMode === 'nodered' && (
                    <button
                      type="button"
                      onClick={() => void disconnectNodeRed()}
                      className="text-[11px] font-medium text-neutral-500 hover:text-red-600 cursor-pointer"
                    >
                      Putuskan (Pakai Lokal)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleConnectServer(serverInput)}
                    disabled={connectingServer || !serverInput.trim()}
                    className="ml-auto h-9 px-4 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {connectingServer ? 'Menghubungkan...' : 'Hubungkan Node-RED'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <footer className="max-w-6xl w-full mx-auto text-center text-xs text-neutral-400">
        ChickSight · Penghitung Anak Ayam DOC Otomatis
      </footer>
    </div>
  );
}
