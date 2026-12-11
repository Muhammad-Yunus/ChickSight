import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  Bell,
  Bird,
  Calendar,
  Camera,
  CheckCircle2,
  Download,
  FileText,
  Home,
  LogOut,
  Moon,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Target,
  Video,
  X,
} from 'lucide-react';
import { AiAssistantSidebar } from './components/AiAssistantSidebar';
import { AuthScreen } from './components/AuthScreen';
import {
  BatchTrendCard,
  ConfidenceTimelineCard,
  InferencePerformanceCard,
  MetricCard,
  TodayThroughputCard,
} from './components/DashboardCharts';
import { LiveCameraHero } from './components/LiveCameraHero';
import { OfflineIndicator, PWAInstallButton } from './components/PWAComponents';
import {
  BatchesView,
  CameraCalibrationView,
  DetectionLogsView,
  ThresholdsView,
} from './components/SecondaryViews';
import { AuthProvider, useAuth } from './context/AuthContext';
import { downloadSnapshotsCsv, getNodeRedLiveWsUrl } from './lib/noderedClient';
import {
  didTrackCrossLine,
  parseRecameraPayload,
  signedSideOfLine,
} from './lib/yoloParser';
import type {
  AlertItem,
  CameraConfig,
  DashboardPayload,
  DetectionSnapshot,
  DocBatch,
  LiveDetectionState,
  NavSection,
} from './types';

function DashboardShell() {
  const { user, loading, token, backendMode, nodeRedUrl, logout, apiFetch } = useAuth();
  const [darkMode, setDarkMode] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);

  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [batches, setBatches] = useState<DocBatch[]>([]);
  const [snapshots, setSnapshots] = useState<DetectionSnapshot[]>([]);
  const [loadingData, setLoadingData] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [liveFrame, setLiveFrame] = useState<LiveDetectionState | null>(null);
  const [sessionCrossedCount, setSessionCrossedCount] = useState(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [directWsConnected, setDirectWsConnected] = useState(false);
  const [directWsError, setDirectWsError] = useState<string | null>(null);
  const [directWsTrigger, setDirectWsTrigger] = useState(0);

  const [savingSnapshot, setSavingSnapshot] = useState(false);

  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const directWsRef = useRef<WebSocket | null>(null);
  const trackHistoryRef = useRef<{
    batchId: number | null;
    tracks: Map<string, { prevX: number; prevY: number; counted: boolean }>;
    prevNodeCountSum: number | null;
    pendingDelta: number;
  }>({
    batchId: null,
    tracks: new Map(),
    prevNodeCountSum: null,
    pendingDelta: 0,
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  const fetchAllData = useCallback(async () => {
    if (!token) return;
    try {
      setLoadError(null);
      const [dashData, batchRows, snapRows] = await Promise.all([
        apiFetch<DashboardPayload>('/api/dashboard'),
        apiFetch<DocBatch[]>('/api/batches'),
        apiFetch<DetectionSnapshot[]>('/api/snapshots?limit=100'),
      ]);
      setDashboard(dashData);
      setBatches(batchRows);
      setSnapshots(snapRows);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Gagal memuat data');
    } finally {
      setLoadingData(false);
    }
  }, [token, apiFetch]);

  useEffect(() => {
    void fetchAllData();
  }, [fetchAllData]);

  // 1. Node-RED WebSocket relay (/ws/live) for reCamera ingest & real-time alerts
  useEffect(() => {
    if (!token || !user || backendMode !== 'nodered' || !nodeRedUrl) {
      setWsConnected(false);
      return;
    }
    const wsUrl = getNodeRedLiveWsUrl(nodeRedUrl, token);
    if (!wsUrl) return;
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onerror = () => setWsConnected(false);

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data) as {
          type?: string;
          userId?: number;
          source?: string;
          frame?: Omit<LiveDetectionState, 'source'>;
          alert?: AlertItem;
        };
        if (msg.userId && msg.userId !== user.id) return;
        if (msg.type === 'detection:frame' && msg.frame) {
          if (!directWsRef.current || directWsRef.current.readyState !== WebSocket.OPEN) {
            setLiveFrame({ ...msg.frame, source: msg.source || 'recamera_ws' });
          }
        } else if (msg.type === 'alert:new' && msg.alert) {
          setDashboard((prev) =>
            prev
              ? {
                  ...prev,
                  alerts: [msg.alert!, ...prev.alerts].slice(0, 20),
                  unreadAlertsCount: prev.unreadAlertsCount + 1,
                }
              : prev,
          );
        }
      } catch {
        // ignore malformed ws message
      }
    };

    return () => {
      ws.close();
    };
  }, [token, user, backendMode, nodeRedUrl]);

  // Reset local track crossing accumulator when active session changes
  const activeBatchId = dashboard?.activeBatch?.id ?? null;
  const activeBatchCounted = dashboard?.activeBatch?.countedTotal ?? 0;

  useEffect(() => {
    if (trackHistoryRef.current.batchId !== activeBatchId) {
      trackHistoryRef.current = {
        batchId: activeBatchId,
        tracks: new Map(),
        prevNodeCountSum: null,
        pendingDelta: 0,
      };
      setSessionCrossedCount(activeBatchCounted);
    } else {
      setSessionCrossedCount((prev) => Math.max(prev, activeBatchCounted));
    }
  }, [activeBatchId, activeBatchCounted]);

  // 2. Direct Browser WebSocket to edge camera (port 8090 binary ArrayBuffer or JSON text)
  const cameraConfig = dashboard?.cameraConfig ?? null;
  const lastAutoSyncRef = useRef<number>(0);

  useEffect(() => {
    let isDisposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    if (directWsRef.current) {
      directWsRef.current.close();
      directWsRef.current = null;
    }
    setDirectWsConnected(false);
    setDirectWsError(null);

    const urlStr = cameraConfig?.wsUrl?.trim();
    if (!urlStr) return;

    const connect = () => {
      if (isDisposed) return;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (directWsRef.current) {
        directWsRef.current.close();
      }

      try {
        const ws = new WebSocket(urlStr);
        ws.binaryType = 'arraybuffer';
        directWsRef.current = ws;

        ws.onopen = () => {
          if (isDisposed) return;
          setDirectWsConnected(true);
          setDirectWsError(null);
        };

        ws.onclose = () => {
          if (isDisposed) return;
          setDirectWsConnected(false);
          reconnectTimer = setTimeout(() => {
            if (!isDisposed) {
              connect();
            }
          }, 5000);
        };

        ws.onerror = () => {
          if (isDisposed) return;
          setDirectWsConnected(false);
          setDirectWsError('Tidak dapat terhubung ke kamera. Pastikan berada di Wi-Fi yang sama.');
        };

        ws.onmessage = async (evt) => {
          if (isDisposed || !cameraConfig) return;
          try {
            let textPayload = '';
            if (evt.data instanceof ArrayBuffer) {
              textPayload = new TextDecoder().decode(new Uint8Array(evt.data));
            } else if (typeof evt.data === 'string') {
              textPayload = evt.data;
            } else if (evt.data instanceof Blob) {
              textPayload = await evt.data.text();
            } else {
              return;
            }

            const raw = JSON.parse(textPayload);
            const parsed = parseRecameraPayload(raw, {
              confidenceThreshold: cameraConfig.confidenceThreshold,
              coordFormat: cameraConfig.coordFormat,
            });
            if (parsed) {
              // Track 2D line-crossing events using Node-RED model node data.lines + data.tracks
              let newlyCrossed = 0;
              const hasTrackIds = parsed.boxes.some(
                (box) => box.trackId !== undefined && box.trackId !== null,
              );

              if (hasTrackIds && parsed.lines.length > 0) {
                for (const box of parsed.boxes) {
                  if (box.trackId === undefined || box.trackId === null) continue;
                  const tid = String(box.trackId);
                  const cx = box.x + box.w / 2;
                  const cy = box.y + box.h / 2;
                  const prev = trackHistoryRef.current.tracks.get(tid);
                  if (!prev) {
                    trackHistoryRef.current.tracks.set(tid, {
                      prevX: cx,
                      prevY: cy,
                      counted: false,
                    });
                  } else {
                    const crossed = parsed.lines.some((line) =>
                      didTrackCrossLine(prev.prevX, prev.prevY, cx, cy, line),
                    );
                    if (!prev.counted && crossed) {
                      prev.counted = true;
                      newlyCrossed += 1;
                    }
                    const primaryLine = parsed.lines[0];
                    if (Math.abs(signedSideOfLine(cx, cy, primaryLine)) > 1e-6) {
                      prev.prevX = cx;
                      prev.prevY = cy;
                    }
                  }
                }
              } else if (parsed.lines.length === 0 && parsed.nodeCounts && parsed.nodeCounts.length > 0) {
                // Fallback only if Draw line for section is not active and tracks are unavailable
                const sum = parsed.nodeCounts.reduce((acc, v) => acc + v, 0);
                const prevSum = trackHistoryRef.current.prevNodeCountSum;
                if (prevSum !== null && sum > prevSum) {
                  newlyCrossed = sum - prevSum;
                }
                trackHistoryRef.current.prevNodeCountSum = sum;
              }

              if (newlyCrossed > 0) {
                trackHistoryRef.current.pendingDelta += newlyCrossed;
                setSessionCrossedCount((c) => c + newlyCrossed);
              }
              if (trackHistoryRef.current.tracks.size > 400) {
                const keys = Array.from(trackHistoryRef.current.tracks.keys());
                for (let k = 0; k < keys.length - 250; k++) {
                  trackHistoryRef.current.tracks.delete(keys[k]);
                }
              }

              setLiveFrame({
                ...parsed,
                crossedDelta: newlyCrossed,
                source: 'recamera_ws',
              });

              // Throttled telemetry/count sync to Node-RED / local storage (3s when crossings occur, 15s idle)
              const now = Date.now();
              const hasPendingDelta = trackHistoryRef.current.pendingDelta > 0;
              const syncIntervalMs = hasPendingDelta ? 3000 : 15000;
              if (
                now - lastAutoSyncRef.current >= syncIntervalMs &&
                (hasPendingDelta || parsed.totalCount > 0)
              ) {
                lastAutoSyncRef.current = now;
                const deltaToSync = trackHistoryRef.current.pendingDelta;
                trackHistoryRef.current.pendingDelta = 0;
                void apiFetch('/api/snapshots', {
                  method: 'POST',
                  body: JSON.stringify({
                    boxes: parsed.boxes,
                    lines: parsed.lines,
                    coordFormat: 'topleft',
                    width: 1,
                    height: 1,
                    crossedDelta: deltaToSync,
                    inferenceMs: parsed.inferenceMs,
                    fps: parsed.fps,
                    source: 'recamera_ws',
                  }),
                })
                  .then(() => fetchAllData())
                  .catch(() => {
                    trackHistoryRef.current.pendingDelta += deltaToSync;
                  });
              }
            }
          } catch {
            // ignore non-json frame
          }
        };
      } catch {
        setDirectWsError('Alamat koneksi kamera tidak valid atau terblokir keamanan browser.');
      }
    };

    connect();

    return () => {
      isDisposed = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
      }
      if (directWsRef.current) {
        directWsRef.current.close();
        directWsRef.current = null;
      }
    };
  }, [
    cameraConfig?.wsUrl,
    cameraConfig?.confidenceThreshold,
    cameraConfig?.coordFormat,
    directWsTrigger,
    apiFetch,
    fetchAllData,
  ]);

  const handleSaveSnapshot = async () => {
    if (!liveFrame) return;
    setSavingSnapshot(true);
    try {
      await apiFetch('/api/snapshots', {
        method: 'POST',
        body: JSON.stringify({
          boxes: liveFrame.boxes,
          lines: liveFrame.lines,
          coordFormat: 'topleft',
          width: 1,
          height: 1,
          crossedDelta: 0,
          inferenceMs: liveFrame.inferenceMs,
          fps: liveFrame.fps,
          source: 'manual_snapshot',
        }),
      });
      await fetchAllData();
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleExportCsv = async () => {
    if (!token) return;
    await downloadSnapshotsCsv(backendMode, nodeRedUrl, token);
  };

  const handleMarkAlertsRead = async () => {
    await apiFetch('/api/alerts/read-all', { method: 'PATCH' });
    setDashboard((prev) =>
      prev
        ? {
            ...prev,
            unreadAlertsCount: 0,
            alerts: prev.alerts.map((a) => ({ ...a, isRead: true })),
          }
        : prev,
    );
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f4f5f0] dark:bg-[#0d0f12] flex items-center justify-center">
        <div className="text-xs font-bold tracking-[0.2em] uppercase text-neutral-400">Memuat sesi...</div>
      </div>
    );
  }

  if (!user) {
    return <AuthScreen darkMode={darkMode} onToggleDark={setDarkMode} />;
  }

  const activeBatch = dashboard?.activeBatch ?? null;
  const latestSnap = dashboard?.latestSnapshot ?? null;

  const liveChuteCount = liveFrame?.totalCount ?? latestSnap?.totalCount ?? 0;
  const activeSessionTotal =
    sessionCrossedCount > 0 ? sessionCrossedCount : (activeBatch?.countedTotal ?? 0);
  const targetCapacity = activeBatch?.targetCount ?? dashboard?.cameraConfig.targetBoxCapacity ?? 100;
  const remainingTarget = Math.max(0, targetCapacity - activeSessionTotal);

  const latestMs = liveFrame?.inferenceMs ?? latestSnap?.inferenceMs ?? 0;
  const latestFps = liveFrame?.fps ?? latestSnap?.fps ?? 0;
  const latestConf = liveFrame?.avgConfidence ?? latestSnap?.avgConfidence ?? 0;

  const navItems: Array<{ id: NavSection; label: string; shortLabel: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Beranda', shortLabel: 'Beranda', icon: <Home className="w-4 h-4" /> },
    { id: 'camera', label: 'Kamera & Garis', shortLabel: 'Kamera', icon: <Camera className="w-4 h-4" /> },
    { id: 'batches', label: 'Sesi DOC', shortLabel: 'Sesi', icon: <Calendar className="w-4 h-4" /> },
    { id: 'thresholds', label: 'Pengaturan Hitungan', shortLabel: 'Atur', icon: <SlidersHorizontal className="w-4 h-4" /> },
    { id: 'logs', label: 'Riwayat Hitungan', shortLabel: 'Riwayat', icon: <FileText className="w-4 h-4" /> },
  ];

  const mobileNavItems = navItems.filter((item) => item.id !== 'thresholds');

  const initials = user.name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#f4f5f0] dark:bg-[#0d0f12] text-neutral-900 dark:text-neutral-100 transition-colors">
      <div className="max-w-[1620px] mx-auto px-3.5 pt-3.5 pb-20 md:p-6 lg:p-7 flex flex-col gap-4 md:gap-5 min-h-screen">
        {/* TOP HEADER BAR */}
        <header className="flex items-center justify-between gap-2 sm:gap-3 min-w-0">
          {/* Brand Zone */}
          <button
            type="button"
            onClick={() => setActiveSection('overview')}
            className="flex items-center gap-1.5 sm:gap-2 cursor-pointer shrink-0 min-h-[44px] md:min-h-0 min-w-0"
          >
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white dark:bg-[#181b21] shadow-[0_2px_10px_rgba(0,0,0,0.04)] flex items-center justify-center shrink-0">
              <Bird className="w-4 h-4 sm:w-5 sm:h-5 text-yellow-600 dark:text-yellow-400" />
            </div>
            <span className="text-[15px] sm:text-[17px] font-semibold tracking-tight whitespace-nowrap">
              ChickSight
            </span>
          </button>

          {/* Desktop Center Search + Camera Trigger */}
          <div className="hidden md:flex items-center gap-2">
            <div className="h-10 w-60 lg:w-72 rounded-full bg-white dark:bg-[#181b21] shadow-[0_2px_10px_rgba(0,0,0,0.03)] px-4 flex items-center gap-2.5">
              <Search className="w-4 h-4 text-neutral-400 shrink-0" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari sesi, riwayat, jalur..."
                className="w-full bg-transparent text-xs text-neutral-800 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-neutral-400 hover:text-neutral-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setActiveSection('camera')}
              title="Hubungkan Kamera"
              className="w-10 h-10 rounded-full bg-white dark:bg-[#181b21] hover:bg-yellow-50 dark:hover:bg-neutral-800 shadow-[0_2px_10px_rgba(0,0,0,0.03)] flex items-center justify-center text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer"
            >
              <Video className="w-4 h-4" />
            </button>
          </div>

          {/* Right Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Mobile search toggle */}
            <button
              type="button"
              onClick={() => setMobileSearchOpen((v) => !v)}
              aria-label="Cari"
              className="md:hidden w-9 h-9 rounded-full bg-white dark:bg-[#181b21] shadow-[0_2px_10px_rgba(0,0,0,0.03)] flex items-center justify-center text-neutral-600 dark:text-neutral-300 cursor-pointer shrink-0"
            >
              <Search className="w-4 h-4" />
            </button>

            <PWAInstallButton variant="pill" />

            <button
              type="button"
              onClick={() => setAiChatOpen((v) => !v)}
              className={`h-9 sm:h-10 px-3 sm:px-4 rounded-full font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                aiChatOpen
                  ? 'bg-neutral-900 dark:bg-yellow-300 text-yellow-400 dark:text-neutral-950 shadow-sm'
                  : 'bg-[#facc15] hover:bg-[#fde047] text-neutral-950 shadow-[0_2px_12px_rgba(234,179,8,0.28)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">AI Assistant</span>
              <span className="sm:hidden">AI</span>
            </button>

            <div className="relative bg-white dark:bg-[#181b21] rounded-full p-0.5 sm:p-1 h-9 sm:h-10 shadow-[0_2px_10px_rgba(0,0,0,0.03)] flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                title="Unduh Log CSV"
                className="hidden sm:flex w-8 h-8 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 items-center justify-center text-neutral-600 dark:text-neutral-300 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAlertsOpen((v) => !v);
                  setAccountOpen(false);
                }}
                title="Notifikasi"
                aria-label="Notifikasi"
                className="relative w-8 h-8 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-300 transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {(dashboard?.unreadAlertsCount ?? 0) > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-600" />
                )}
              </button>

              {alertsOpen && (
                <div className="absolute right-0 top-11 sm:top-12 z-40 w-[calc(100vw-28px)] max-w-[320px] rounded-[22px] bg-white dark:bg-[#181b21] shadow-xl border border-neutral-200/70 dark:border-neutral-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">Notifikasi Sistem</span>
                    <button
                      type="button"
                      onClick={() => void handleMarkAlertsRead()}
                      className="text-[11px] font-medium text-yellow-700 dark:text-yellow-400 hover:underline cursor-pointer"
                    >
                      Tandai dibaca
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-2">
                    {(dashboard?.alerts ?? []).length === 0 ? (
                      <p className="text-xs text-neutral-500 py-4 text-center">
                        Tidak ada peringatan tercatat.
                      </p>
                    ) : (
                      dashboard?.alerts.map((a) => (
                        <div
                          key={a.id}
                          className={`p-2.5 rounded-xl text-xs border ${
                            a.isRead
                              ? 'bg-neutral-50 dark:bg-[#111318] border-transparent text-neutral-500'
                              : 'bg-yellow-50/70 dark:bg-yellow-950/20 border-yellow-200 dark:border-yellow-900/40'
                          }`}
                        >
                          <div className="font-semibold text-neutral-900 dark:text-neutral-100">
                            {a.title}
                          </div>
                          <div className="mt-0.5 text-neutral-600 dark:text-neutral-400">
                            {a.message}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Theme toggle (visible on sm+ in header; accessible inside account menu on < sm) */}
            <div className="hidden sm:flex bg-white dark:bg-[#181b21] rounded-full p-1 h-10 shadow-[0_2px_10px_rgba(0,0,0,0.03)] items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setDarkMode(true)}
                aria-label="Mode Gelap"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  darkMode
                    ? 'bg-neutral-800 text-yellow-400'
                    : 'text-neutral-500 hover:text-neutral-900'
                }`}
              >
                <Moon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setDarkMode(false)}
                aria-label="Mode Terang"
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  !darkMode
                    ? 'bg-[#facc15] text-neutral-950'
                    : 'text-neutral-400 hover:text-neutral-100'
                }`}
              >
                <Sun className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile Account Avatar */}
            <div className="relative md:hidden shrink-0">
              <button
                type="button"
                onClick={() => {
                  setAccountOpen((v) => !v);
                  setAlertsOpen(false);
                }}
                aria-label="Akun Operator"
                className="w-9 h-9 rounded-full bg-yellow-400 text-neutral-950 font-semibold text-xs flex items-center justify-center cursor-pointer"
              >
                {initials}
              </button>
              {accountOpen && (
                <div className="absolute right-0 top-11 z-40 w-64 rounded-[22px] bg-white dark:bg-[#181b21] shadow-xl border border-neutral-200/70 dark:border-neutral-800 p-4 space-y-2.5">
                  <div className="pb-1 border-b border-neutral-100 dark:border-neutral-800">
                    <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {user.name}
                    </div>
                    <div className="text-xs text-neutral-500 truncate">{user.email}</div>
                    <div className="text-[11px] font-mono text-yellow-700 dark:text-yellow-400 mt-1">
                      Peran: {user.role}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDarkMode((d) => !d)}
                    className="sm:hidden w-full h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {darkMode ? <Sun className="w-3.5 h-3.5 text-yellow-400" /> : <Moon className="w-3.5 h-3.5" />}
                    <span>{darkMode ? 'Mode Terang' : 'Mode Gelap'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleExportCsv();
                      setAccountOpen(false);
                    }}
                    className="sm:hidden w-full h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Unduh Log CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveSection('thresholds');
                      setAccountOpen(false);
                    }}
                    className="w-full h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Pengaturan Hitungan</span>
                  </button>
                  <PWAInstallButton
                    variant="menu"
                    onActionComplete={() => setAccountOpen(false)}
                  />
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="w-full h-10 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Keluar</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Mobile Expandable Search Input */}
        {mobileSearchOpen && (
          <div className="md:hidden h-11 rounded-full bg-white dark:bg-[#181b21] shadow-[0_2px_10px_rgba(0,0,0,0.04)] px-4 flex items-center gap-2.5">
            <Search className="w-4 h-4 text-neutral-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari sesi, riwayat, jalur..."
              className="w-full bg-transparent text-xs text-neutral-800 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="p-1 text-neutral-400 hover:text-neutral-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        {/* WORKSPACE: FLOATING VERTICAL RAIL + BENTO CONTENT + AI SIDEBAR CHAT */}
        <div className="flex gap-5 flex-1 min-w-0 items-start">
          {/* Left Floating Vertical Sidebar Rail (Desktop) */}
          <aside className="hidden md:flex flex-col justify-between w-[54px] shrink-0 py-1 sticky top-6 h-[calc(100vh-112px)]">
            <nav
              aria-label="Navigasi utama"
              className="bg-white dark:bg-[#181b21] rounded-full py-2 px-1.5 shadow-[0_4px_20px_-4px_rgba(0,0,0,0.05)] flex flex-col items-center gap-2"
            >
              {navItems.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    title={item.label}
                    aria-label={item.label}
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#eab308] text-neutral-950 shadow-sm'
                        : 'text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 hover:text-neutral-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    {item.icon}
                  </button>
                );
              })}
            </nav>

            <div className="relative bg-white dark:bg-[#181b21] rounded-full py-2 px-1.5 shadow-[0_4px_20px_-4px_rgba(0,0,0,0.05)] flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveSection('thresholds')}
                title="Pengaturan Parameter"
                aria-label="Pengaturan Parameter"
                className="w-10 h-10 rounded-full text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center transition-colors cursor-pointer"
              >
                <Settings className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAccountOpen((v) => !v);
                  setAlertsOpen(false);
                }}
                title={user.name}
                aria-label="Akun Operator"
                className="w-9 h-9 rounded-full bg-yellow-400 text-neutral-950 font-semibold text-xs flex items-center justify-center cursor-pointer"
              >
                {initials}
              </button>

              {accountOpen && (
                <div className="hidden md:block absolute left-16 bottom-0 z-40 w-64 rounded-[22px] bg-white dark:bg-[#181b21] shadow-xl border border-neutral-200/70 dark:border-neutral-800 p-4 space-y-3">
                  <div>
                    <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                      {user.name}
                    </div>
                    <div className="text-xs text-neutral-500 truncate">{user.email}</div>
                    <div className="text-[11px] font-mono text-yellow-700 dark:text-yellow-400 mt-1">
                      Peran: {user.role}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="w-full h-9 rounded-xl bg-neutral-100 dark:bg-neutral-800 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Keluar</span>
                  </button>
                </div>
              )}
            </div>
          </aside>

          {/* Main Content Viewport */}
          <main className="flex-1 min-w-0 space-y-4">
            <PWAInstallButton variant="banner" />
            {loadError && (
              <div className="mb-4 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 px-4 py-3 text-xs font-medium text-red-700 dark:text-red-300 flex items-center justify-between">
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={() => void fetchAllData()}
                  className="underline font-semibold cursor-pointer"
                >
                  Muat Ulang
                </button>
              </div>
            )}

            {loadingData || !dashboard ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                <div className="lg:col-span-8 h-[280px] sm:h-[374px] rounded-[28px] bg-white/70 dark:bg-[#181b21]/70 animate-pulse" />
                <div className="lg:col-span-4 h-[280px] sm:h-[374px] rounded-[28px] bg-white/70 dark:bg-[#181b21]/70 animate-pulse" />
              </div>
            ) : activeSection === 'overview' ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                {/* LEFT 8-COLUMN SPAN */}
                <div className="lg:col-span-8 flex flex-col gap-4 sm:gap-5">
                  <LiveCameraHero
                    config={dashboard.cameraConfig}
                    activeBatch={activeBatch}
                    liveFrame={liveFrame}
                    sessionCrossedCount={activeSessionTotal}
                    wsConnected={wsConnected}
                    directWsConnected={directWsConnected}
                    onSaveSnapshot={handleSaveSnapshot}
                    onOpenCameraSetup={() => setActiveSection('camera')}
                    savingSnapshot={savingSnapshot}
                  />

                  <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-5 flex-1">
                    {/* 2x2 Chute Telemetry Metric Cards */}
                    <div className="xl:col-span-5 grid grid-cols-2 gap-3 sm:gap-4">
                      <MetricCard
                        title="Di Prosotan"
                        subtitle="Terlihat di layar"
                        value={liveChuteCount}
                        unit="ekor"
                        icon={<Activity className="w-4 h-4" />}
                        highlight={liveChuteCount > 0}
                        onClick={() => setActiveSection('camera')}
                      />
                      <MetricCard
                        title="Total Sesi"
                        subtitle={activeBatch ? activeBatch.batchCode : 'Belum ada sesi'}
                        value={activeSessionTotal}
                        unit="ekor"
                        icon={<ArrowDownToLine className="w-4 h-4" />}
                        highlight={Boolean(activeBatch && activeSessionTotal > 0)}
                        onClick={() => setActiveSection('batches')}
                      />
                      <MetricCard
                        title="Total Hari Ini"
                        subtitle="Akumulasi harian"
                        value={dashboard.todayTotalCounted}
                        unit="ekor"
                        icon={<CheckCircle2 className="w-4 h-4" />}
                        onClick={() => setActiveSection('logs')}
                      />
                      <MetricCard
                        title="Sisa Target"
                        subtitle={`Target ${targetCapacity} ekor`}
                        value={remainingTarget}
                        unit="ekor"
                        icon={<Target className="w-4 h-4" />}
                        onClick={() => setActiveSection('thresholds')}
                      />
                    </div>

                    {/* Wide 7-Day Trend Bar Card */}
                    <div className="xl:col-span-7">
                      <BatchTrendCard
                        todayTotal={dashboard.todayTotalCounted}
                        dailyTrend={dashboard.dailyTrend}
                        onOpenBatches={() => setActiveSection('batches')}
                      />
                    </div>
                  </div>
                </div>

                {/* RIGHT 4-COLUMN SPAN */}
                <div className="lg:col-span-4 flex flex-col gap-4 sm:gap-5">
                  <TodayThroughputCard
                    todayTotal={dashboard.todayTotalCounted}
                    batchesCount={dashboard.batchesCount}
                    recentSnapshots={dashboard.recentSnapshots}
                    onOpenLogs={() => setActiveSection('logs')}
                  />
                  <InferencePerformanceCard
                    latestMs={latestMs}
                    latestFps={latestFps}
                    latestConf={latestConf}
                    recentSnapshots={dashboard.recentSnapshots}
                    onOpenThresholds={() => setActiveSection('thresholds')}
                  />
                  <ConfidenceTimelineCard
                    latestConf={latestConf}
                    recentSnapshots={dashboard.recentSnapshots}
                    onOpenLogs={() => setActiveSection('logs')}
                  />
                </div>
              </div>
            ) : activeSection === 'camera' ? (
              <CameraCalibrationView
                config={dashboard.cameraConfig}
                liveFrame={liveFrame}
                onSaved={(updated: CameraConfig) => {
                  setDashboard((prev) => (prev ? { ...prev, cameraConfig: updated } : prev));
                }}
                directWsConnected={directWsConnected}
                directWsError={directWsError}
                onReconnectDirectWs={() => setDirectWsTrigger((t) => t + 1)}
              />
            ) : activeSection === 'batches' ? (
              <BatchesView
                batches={batches}
                searchQuery={searchQuery}
                defaultCapacity={dashboard.cameraConfig.targetBoxCapacity}
                onChanged={fetchAllData}
              />
            ) : activeSection === 'thresholds' ? (
              <ThresholdsView
                config={dashboard.cameraConfig}
                onSaved={(updated: CameraConfig) => {
                  setDashboard((prev) => (prev ? { ...prev, cameraConfig: updated } : prev));
                }}
              />
            ) : (
              <DetectionLogsView
                snapshots={snapshots}
                searchQuery={searchQuery}
                onExportCsv={() => void handleExportCsv()}
              />
            )}
          </main>

          {/* RIGHT SIDEBAR CHAT WINDOW (Docked sidebar on desktop lg+, bottom sheet on mobile) */}
          <AiAssistantSidebar
            open={aiChatOpen}
            onClose={() => setAiChatOpen(false)}
            liveFrame={liveFrame}
          />
        </div>
      </div>

      {/* Mobile Bottom Navigation (Compact thumb zone <= 15% height, 44px+ hitboxes) */}
      <nav
        aria-label="Navigasi seluler"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#181b21]/95 backdrop-blur-md border-t border-neutral-200 dark:border-neutral-800 px-2 pt-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))] grid grid-cols-4 items-center"
      >
        {mobileNavItems.map((item) => {
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveSection(item.id)}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors cursor-pointer ${
                isActive
                  ? 'text-yellow-700 dark:text-yellow-400 font-semibold'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              <span
                className={`w-8 h-6 rounded-full flex items-center justify-center ${
                  isActive ? 'bg-[#facc15] text-neutral-950' : ''
                }`}
              >
                {item.icon}
              </span>
              <span className="text-[10px] leading-none">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <DashboardShell />
      <OfflineIndicator />
    </AuthProvider>
  );
}
