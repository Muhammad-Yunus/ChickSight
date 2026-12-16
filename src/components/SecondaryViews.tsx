import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  GitCommitHorizontal,
  Loader2,
  Plus,
  Radar,
  RefreshCw,
  RotateCcw,
  Server,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  configToCountingLine,
  getLineCountingNormal,
  getOrientationForDirection,
  normalizeLineDirection,
} from '../lib/yoloParser';
import type {
  CameraConfig,
  DetectionSnapshot,
  DiscoveredCameraClient,
  DocBatch,
  LineDirection,
  LineOrientation,
  LiveDetectionState,
} from '../types';

export function CameraCalibrationView({
  config,
  liveFrame,
  onSaved,
  directWsConnected,
  directWsError,
  onReconnectDirectWs,
}: {
  config: CameraConfig;
  liveFrame: LiveDetectionState | null;
  onSaved: (updated: CameraConfig) => void;
  directWsConnected: boolean;
  directWsError: string | null;
  onReconnectDirectWs: () => void;
}) {
  const { apiFetch, backendMode, nodeRedUrl, connectNodeRed, disconnectNodeRed, scanNodeRed } = useAuth();
  const [scanning, setScanning] = useState(false);
  const [hasScanned, setHasScanned] = useState(false);
  const [devices, setDevices] = useState<DiscoveredCameraClient[]>([]);
  const [pairingId, setPairingId] = useState<string | null>(null);
  const [showManual, setShowManual] = useState(false);
  const defaultServerUrl =
    typeof window !== 'undefined' && window.location.hostname
      ? `http://${window.location.hostname}:1880`
      : 'http://192.168.42.1:1880';
  const [serverInput, setServerInput] = useState(nodeRedUrl || defaultServerUrl);
  const [foundServers, setFoundServers] = useState<string[]>([]);
  const [scanningServer, setScanningServer] = useState(false);
  const [connectingServer, setConnectingServer] = useState(false);
  const [serverMsg, setServerMsg] = useState<string | null>(null);

  useEffect(() => {
    if (nodeRedUrl) setServerInput(nodeRedUrl);
  }, [nodeRedUrl]);

  const [form, setForm] = useState({
    name: config.name,
    wsUrl: config.wsUrl,
    mjpegUrl: config.mjpegUrl,
    coordFormat: config.coordFormat,
  });
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const initialDir = normalizeLineDirection(config.lineDirection, config.lineOrientation);
  const [lineOrientation, setLineOrientation] = useState<LineOrientation>(
    getOrientationForDirection(initialDir),
  );
  const [lineDirection, setLineDirection] = useState<LineDirection>(initialDir);
  const [linePosition, setLinePosition] = useState<number>(
    Number(Math.min(0.9, Math.max(0.1, config.linePosition ?? 0.55)).toFixed(2)),
  );
  const [savingLine, setSavingLine] = useState(false);
  const [lineMsg, setLineMsg] = useState<string | null>(null);
  const previewSvgRef = useRef<SVGSVGElement | null>(null);
  const isDraggingLineRef = useRef(false);

  useEffect(() => {
    setForm({
      name: config.name,
      wsUrl: config.wsUrl,
      mjpegUrl: config.mjpegUrl,
      coordFormat: config.coordFormat,
    });
    const nextDir = normalizeLineDirection(config.lineDirection, config.lineOrientation);
    setLineOrientation(getOrientationForDirection(nextDir));
    setLineDirection(nextDir);
    setLinePosition(Number(Math.min(0.9, Math.max(0.1, config.linePosition ?? 0.55)).toFixed(2)));
  }, [config]);

  const probeBrowserCamera8090 = useCallback(async (): Promise<DiscoveredCameraClient[]> => {
    if (typeof window === 'undefined') return [];
    const candidates: Array<{ ip: string; name: string; mode: 'ap' | 'lan'; signalNote: string }> = [
      {
        ip: '192.168.42.1',
        name: 'Kamera Prosotan (Hotspot Kamera)',
        mode: 'ap',
        signalNote: 'Terhubung langsung ke Hotspot Kamera (AP)',
      },
    ];
    const host = window.location.hostname;
    if (host && host !== 'localhost' && host !== '127.0.0.1' && host !== '192.168.42.1') {
      candidates.push({
        ip: host,
        name: `Kamera Prosotan (${host})`,
        mode: 'lan',
        signalNote: `Kamera di host saat ini · ${host}`,
      });
    }

    const checks = candidates.map(
      (cand) =>
        new Promise<DiscoveredCameraClient | null>((resolve) => {
          const url = `ws://${cand.ip}:8090`;
          let settled = false;
          let ws: WebSocket | null = null;
          const finish = (ok: boolean) => {
            if (settled) return;
            settled = true;
            if (ws) {
              try {
                ws.close();
              } catch {
                // ignore
              }
            }
            if (!ok) {
              resolve(null);
              return;
            }
            resolve({
              deviceId: `browser_${cand.ip.replace(/\./g, '_')}`,
              ip: cand.ip,
              name: cand.name,
              mode: cand.mode,
              wsUrl: url,
              mjpegUrl: '',
              openPorts: [8090],
              signalNote: cand.signalNote,
            });
          };

          const timer = setTimeout(() => finish(false), 1200);
          try {
            ws = new WebSocket(url);
            ws.binaryType = 'arraybuffer';
            ws.onopen = () => {
              clearTimeout(timer);
              finish(true);
            };
            ws.onerror = () => {
              clearTimeout(timer);
              finish(false);
            };
          } catch {
            clearTimeout(timer);
            finish(false);
          }
        }),
    );

    const results = await Promise.all(checks);
    return results.filter((d): d is DiscoveredCameraClient => d !== null);
  }, []);

  const handleScan = useCallback(async () => {
    setScanning(true);
    setErrorMsg(null);
    try {
      const [serverRes, browserDevices] = await Promise.all([
        backendMode === 'nodered'
          ? apiFetch<{ devices: DiscoveredCameraClient[] }>('/api/camera/scan', {
              method: 'POST',
            }).catch(() => ({ devices: [] as DiscoveredCameraClient[] }))
          : Promise.resolve({ devices: [] as DiscoveredCameraClient[] }),
        probeBrowserCamera8090(),
      ]);

      const merged = [...(serverRes.devices ?? [])];
      for (const bDev of browserDevices) {
        if (!merged.some((sDev) => sDev.ip === bDev.ip || sDev.wsUrl === bDev.wsUrl)) {
          merged.push(bDev);
        }
      }
      setDevices(merged);
      setHasScanned(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memindai kamera di sekitar');
    } finally {
      setScanning(false);
    }
  }, [apiFetch, backendMode, probeBrowserCamera8090]);

  useEffect(() => {
    void handleScan();
  }, [handleScan]);

  const handlePairDevice = async (device: DiscoveredCameraClient) => {
    setPairingId(device.deviceId);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const updated = device.deviceId.startsWith('browser_')
        ? await apiFetch<CameraConfig>('/api/camera', {
            method: 'PUT',
            body: JSON.stringify({
              ...config,
              name: device.name,
              wsUrl: device.wsUrl,
              mjpegUrl: device.mjpegUrl,
              modelName: 'Deteksi DOC Prosotan',
              coordFormat: 'center',
            }),
          })
        : await apiFetch<CameraConfig>('/api/camera/pair', {
            method: 'POST',
            body: JSON.stringify({ deviceId: device.deviceId }),
          });
      onSaved(updated);
      onReconnectDirectWs();
      setStatusMsg(`Terhubung! Kamera "${updated.name}" siap menghitung anak ayam di prosotan.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menghubungkan kamera');
    } finally {
      setPairingId(null);
    }
  };

  const handleSaveCalibration = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const updated = await apiFetch<CameraConfig>('/api/camera', {
        method: 'PUT',
        body: JSON.stringify({
          ...config,
          name: form.name,
          wsUrl: form.wsUrl,
          mjpegUrl: form.mjpegUrl,
          modelName: 'Deteksi DOC Prosotan',
          coordFormat: form.coordFormat,
        }),
      });
      onSaved(updated);
      onReconnectDirectWs();
      setStatusMsg('Pengaturan alamat kamera berhasil disimpan.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveLineConfig = async () => {
    setSavingLine(true);
    setLineMsg(null);
    setErrorMsg(null);
    try {
      const updated = await apiFetch<CameraConfig>('/api/camera', {
        method: 'PUT',
        body: JSON.stringify({
          ...config,
          lineOrientation,
          linePosition,
          lineDirection,
        }),
      });
      onSaved(updated);
      setLineMsg('Garis hitung & arah prosotan berhasil disimpan ke konfigurasi.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyimpan garis hitung');
    } finally {
      setSavingLine(false);
    }
  };

  const handleSelectOrientation = (nextOrientation: LineOrientation) => {
    setLineOrientation(nextOrientation);
    setLineDirection(nextOrientation === 'vertical' ? 'left_to_right' : 'top_to_bottom');
    setLineMsg(null);
  };

  const updateLineFromPointer = (clientX: number, clientY: number) => {
    const el = previewSvgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const raw =
      lineOrientation === 'vertical'
        ? (clientX - rect.left) / rect.width
        : (clientY - rect.top) / rect.height;
    const clamped = Number(Math.min(0.9, Math.max(0.1, raw)).toFixed(2));
    setLinePosition(clamped);
    setLineMsg(null);
  };

  const isCameraConfigured = Boolean(config.wsUrl || config.mjpegUrl);
  const previewLine = configToCountingLine({
    lineOrientation,
    linePosition,
    lineDirection,
  });
  const trackedBoxes = (liveFrame?.boxes ?? []).filter(
    (b) => b.trackId !== undefined && b.trackId !== null,
  );

  const dirLabels: Record<LineDirection, { before: string; after: string; short: string }> = {
    top_to_bottom: { before: 'Atas · Masuk', after: 'Bawah · Hitung ↓', short: 'Atas → Bawah' },
    bottom_to_top: { before: 'Bawah · Masuk', after: 'Atas · Hitung ↑', short: 'Bawah → Atas' },
    left_to_right: { before: 'Kiri · Masuk', after: 'Kanan · Hitung →', short: 'Kiri → Kanan' },
    right_to_left: { before: 'Kanan · Masuk', after: 'Kiri · Hitung ←', short: 'Kanan → Kiri' },
  };

  let areaAPolygonPoints = '';
  let arrowData: { x1: number; y1: number; x2: number; y2: number } | null = null;
  {
    const x1 = previewLine.x1 * 100;
    const y1 = previewLine.y1 * 100;
    const x2 = previewLine.x2 * 100;
    const y2 = previewLine.y2 * 100;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len > 0.1) {
      const ux = dx / len;
      const uy = dy / len;
      const { nx, ny } = getLineCountingNormal(previewLine, lineDirection);
      const span = 240;
      areaAPolygonPoints = [
        `${x1 - ux * span},${y1 - uy * span}`,
        `${x2 + ux * span},${y2 + uy * span}`,
        `${x2 + ux * span + nx * span},${y2 + uy * span + ny * span}`,
        `${x1 - ux * span + nx * span},${y1 - uy * span + ny * span}`,
      ].join(' ');
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      arrowData = {
        x1: mx - nx * 7,
        y1: my - ny * 7,
        x2: mx + nx * 10,
        y2: my + ny * 10,
      };
    }
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* LEFT: Tuya-Style Camera Pairing + Node-RED Server */}
      <div className="lg:col-span-7 space-y-5">
        <div className="rounded-[24px] bg-white dark:bg-[#181b21] p-5 sm:p-6 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
                Hubungkan Kamera Prosotan
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                Pindai kamera otomatis di jaringan Wi-Fi atau hotspot bawaan kamera.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleScan()}
              disabled={scanning}
              className="inline-flex items-center gap-1.5 px-4 h-10 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              <span>{scanning ? 'Memindai...' : 'Pindai Ulang'}</span>
            </button>
          </div>

          {statusMsg && (
            <div className="rounded-xl bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-200 dark:border-yellow-900/50 px-3.5 py-2.5 text-xs font-medium text-yellow-900 dark:text-yellow-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-yellow-600 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {/* Radar Scanner Visual */}
          <div className="rounded-2xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200/70 dark:border-neutral-800 p-5 flex flex-col sm:flex-row items-center gap-5">
            <div className="relative w-24 h-24 shrink-0 flex items-center justify-center">
              {scanning && (
                <>
                  <span className="absolute inset-0 rounded-full bg-yellow-400/25 animate-ping" />
                  <span className="absolute inset-2 rounded-full border border-yellow-400/50 animate-pulse" />
                </>
              )}
              <div
                className={`relative w-16 h-16 rounded-full flex items-center justify-center border-2 transition-colors ${
                  scanning
                    ? 'bg-yellow-400/20 border-yellow-400 text-yellow-600 dark:text-yellow-400'
                    : devices.length > 0
                      ? 'bg-yellow-400 border-yellow-400 text-neutral-950'
                      : 'bg-white dark:bg-[#181b21] border-neutral-200 dark:border-neutral-700 text-neutral-500'
                }`}
              >
                {scanning ? (
                  <Radar className="w-7 h-7 animate-pulse" />
                ) : (
                  <Camera className="w-7 h-7" />
                )}
              </div>
            </div>

            <div className="flex-1 text-center sm:text-left space-y-2">
              <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {scanning
                  ? 'Memindai kamera di Wi-Fi & Hotspot Kamera...'
                  : devices.length > 0
                    ? `Ditemukan ${devices.length} kamera siap dihubungkan`
                    : 'Belum ada kamera ditemukan di jaringan'}
              </div>
              <ol className="text-xs text-neutral-500 dark:text-neutral-400 space-y-1">
                <li>1. Arahkan kamera menghadap jalur prosotan anak ayam.</li>
                <li>2. Sambungkan HP/komputer ke Wi-Fi yang sama atau ke Wi-Fi bawaan kamera, lalu ketuk perangkat di bawah.</li>
              </ol>
            </div>
          </div>

          {/* Discovered Devices List */}
          <div className="space-y-2.5">
            {scanning && devices.length === 0 ? (
              <div className="py-6 text-center text-xs text-neutral-500 flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-yellow-500" />
                <span>Mencari perangkat kamera di sekitar...</span>
              </div>
            ) : devices.length > 0 ? (
              devices.map((dev) => {
                const isAlreadyPaired =
                  Boolean(config.wsUrl && config.wsUrl === dev.wsUrl) ||
                  Boolean(config.mjpegUrl && config.mjpegUrl === dev.mjpegUrl);
                const isPairing = pairingId === dev.deviceId;

                return (
                  <button
                    key={dev.deviceId}
                    type="button"
                    disabled={Boolean(pairingId)}
                    onClick={() => void handlePairDevice(dev)}
                    className={`w-full text-left p-4 rounded-2xl border transition-all flex items-center justify-between gap-3 cursor-pointer ${
                      isAlreadyPaired
                        ? 'bg-yellow-50/70 dark:bg-yellow-950/20 border-yellow-400'
                        : 'bg-white dark:bg-[#111318] border-neutral-200 dark:border-neutral-800 hover:border-yellow-400'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-2xl bg-yellow-400/15 text-yellow-700 dark:text-yellow-400 flex items-center justify-center shrink-0">
                        <Camera className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                          {dev.name}
                        </div>
                        <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                          {dev.mode === 'ap' ? 'Hotspot Bawaan Kamera' : 'Wi-Fi Lokal'} · {dev.ip}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 px-3.5 py-2 rounded-full text-xs font-semibold flex items-center gap-1.5 ${
                        isAlreadyPaired
                          ? 'bg-yellow-400 text-neutral-950'
                          : 'bg-neutral-900 dark:bg-yellow-400 text-white dark:text-neutral-950'
                      }`}
                    >
                      {isPairing ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Menghubungkan...</span>
                        </>
                      ) : isAlreadyPaired ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Terhubung</span>
                        </>
                      ) : (
                        <span>Hubungkan</span>
                      )}
                    </span>
                  </button>
                );
              })
            ) : hasScanned ? (
              <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 p-5 text-center space-y-2">
                <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Kamera belum terdeteksi secara otomatis.
                </p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 max-w-md mx-auto leading-relaxed">
                  Periksa apakah perangkat ini sudah tersambung ke Wi-Fi yang sama atau hotspot bawaan kamera, lalu tekan Pindai Ulang.
                </p>
              </div>
            ) : null}
          </div>

          {/* Current Camera Status Bar */}
          <div className="rounded-2xl bg-neutral-50 dark:bg-[#111318] p-4 flex flex-wrap items-center justify-between gap-3 border border-neutral-200/70 dark:border-neutral-800">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                  directWsConnected
                    ? 'bg-yellow-400 text-neutral-950'
                    : 'bg-neutral-200 dark:bg-neutral-800 text-neutral-500'
                }`}
              >
                {directWsConnected ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                  {config.name}
                </div>
                <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  {directWsConnected
                    ? 'Kamera aktif & mengirim gambar langsung'
                    : isCameraConfigured
                      ? directWsError || 'Kamera tersimpan, menunggu sinyal aktif'
                      : 'Belum ada kamera terpasang'}
                </div>
              </div>
            </div>
            {isCameraConfigured && (
              <button
                type="button"
                onClick={onReconnectDirectWs}
                className="px-3.5 h-9 rounded-full bg-white dark:bg-[#181b21] border border-neutral-200 dark:border-neutral-700 text-xs font-semibold hover:border-yellow-400 transition-colors cursor-pointer"
              >
                Segarkan Koneksi
              </button>
            )}
          </div>

          {/* Discreet Manual Fallback Accordion */}
          <div className="border-t border-neutral-100 dark:border-neutral-800 pt-3">
            <button
              type="button"
              onClick={() => setShowManual((v) => !v)}
              className="w-full flex items-center justify-between py-2 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer"
            >
              <span>Pengaturan Alamat Manual (Opsional)</span>
              {showManual ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showManual && (
              <form onSubmit={handleSaveCalibration} className="pt-3 space-y-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                    Nama Kamera
                  </label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full h-10 px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                      Alamat Data Kamera
                    </label>
                    <input
                      type="text"
                      value={form.wsUrl}
                      onChange={(e) => setForm({ ...form, wsUrl: e.target.value })}
                      placeholder="ws://192.168.42.1:8090"
                      className="w-full h-10 px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
                      Alamat Video Kamera
                    </label>
                    <input
                      type="text"
                      value={form.mjpegUrl}
                      onChange={(e) => setForm({ ...form, mjpegUrl: e.target.value })}
                      placeholder="http://192.168.42.1:8080/?action=stream"
                      className="w-full h-10 px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 h-10 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  >
                    {saving ? 'Menyimpan...' : 'Simpan Alamat Manual'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Node-RED Backend Server Connection Card */}
        <div className="rounded-[24px] bg-white dark:bg-[#181b21] p-5 sm:p-6 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                  backendMode === 'nodered'
                    ? 'bg-yellow-400 text-neutral-950'
                    : 'bg-neutral-100 dark:bg-neutral-800 text-neutral-500'
                }`}
              >
                <Server className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                  {backendMode === 'nodered' ? 'Backend Node-RED Terhubung' : 'Mode Frontend Lokal'}
                </h3>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                  {backendMode === 'nodered'
                    ? nodeRedUrl
                    : 'Hubungkan ke Node-RED (:1880) dengan flow nodered/flows.json untuk penyimpanan terpusat.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                setScanningServer(true);
                setServerMsg(null);
                try {
                  const found = await scanNodeRed();
                  setFoundServers(found);
                  if (found.length === 0) {
                    setServerMsg('Server Node-RED (:1880) tidak ditemukan otomatis. Isi alamat IP di bawah.');
                  }
                } finally {
                  setScanningServer(false);
                }
              }}
              disabled={scanningServer}
              className="shrink-0 h-9 px-3.5 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-yellow-100 dark:hover:bg-neutral-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              {scanningServer ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radar className="w-3.5 h-3.5" />}
              <span>Pindai Node-RED</span>
            </button>
          </div>

          {foundServers.length > 0 && (
            <div className="space-y-1.5">
              {foundServers.map((url) => (
                <button
                  key={url}
                  type="button"
                  onClick={async () => {
                    setConnectingServer(true);
                    const ok = await connectNodeRed(url);
                    setConnectingServer(false);
                    if (!ok) setServerMsg('Gagal terhubung ke ' + url);
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-yellow-50 dark:bg-yellow-950/20 border border-yellow-300 dark:border-yellow-800 text-xs font-mono flex items-center justify-between cursor-pointer"
                >
                  <span>{url}</span>
                  <span className="font-sans font-semibold text-yellow-800 dark:text-yellow-300">Hubungkan</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
              placeholder="http://192.168.1.50:1880"
              className="flex-1 min-w-[180px] h-10 px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-xs font-mono"
            />
            <button
              type="button"
              disabled={connectingServer || !serverInput.trim()}
              onClick={async () => {
                setConnectingServer(true);
                setServerMsg(null);
                const ok = await connectNodeRed(serverInput);
                setConnectingServer(false);
                if (!ok) {
                  setServerMsg('Gagal terhubung. Pastikan Node-RED sudah mengimpor nodered/flows.json.');
                }
              }}
              className="h-10 px-4 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {connectingServer ? 'Menghubungkan...' : 'Simpan & Hubungkan'}
            </button>
            {backendMode === 'nodered' && (
              <button
                type="button"
                onClick={() => void disconnectNodeRed()}
                className="h-10 px-3.5 rounded-full bg-neutral-100 dark:bg-neutral-800 text-xs font-semibold text-neutral-600 dark:text-neutral-300 hover:text-red-600 cursor-pointer"
              >
                Putuskan
              </button>
            )}
          </div>

          {serverMsg && (
            <p className="text-xs text-red-600 dark:text-red-400">{serverMsg}</p>
          )}
        </div>
      </div>

      {/* RIGHT: Interactive Browser Counting Line & Direction Calibration */}
      <div className="lg:col-span-5 rounded-[24px] bg-white dark:bg-[#181b21] p-5 sm:p-6 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] flex flex-col justify-between gap-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              Garis Hitung &amp; Arah Prosotan
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
              Pelacakan ID &amp; penghitungan lintas garis berjalan penuh di browser agar YOLO reCamera tetap maksimal.
            </p>
          </div>
          <div className="w-9 h-9 rounded-full bg-yellow-400 text-neutral-950 flex items-center justify-center shrink-0">
            <GitCommitHorizontal className="w-4 h-4" />
          </div>
        </div>

        {/* Interactive Chute Line Preview (drag/click directly to move line) */}
        <div
          className="relative max-h-[270px] w-full mx-auto rounded-2xl bg-[#14171c] overflow-hidden border border-neutral-200 dark:border-neutral-800 select-none touch-none"
          style={{
            aspectRatio:
              liveFrame?.frameWidth && liveFrame?.frameHeight
                ? `${liveFrame.frameWidth} / ${liveFrame.frameHeight}`
                : '1 / 1',
          }}
        >
          {liveFrame?.imageBase64 && (
            <img
              src={liveFrame.imageBase64}
              alt="Preview Prosotan"
              className="absolute inset-0 w-full h-full object-fill opacity-80 pointer-events-none"
            />
          )}
          <svg
            ref={previewSvgRef}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            onPointerDown={(e) => {
              isDraggingLineRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateLineFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (isDraggingLineRef.current) {
                updateLineFromPointer(e.clientX, e.clientY);
              }
            }}
            onPointerUp={() => {
              isDraggingLineRef.current = false;
            }}
            onPointerCancel={() => {
              isDraggingLineRef.current = false;
            }}
            className={`relative z-10 w-full h-full block ${
              lineOrientation === 'vertical' ? 'cursor-ew-resize' : 'cursor-ns-resize'
            }`}
          >
            <defs>
              <clipPath id="node-line-frame-clip">
                <rect x="0" y="0" width="100" height="100" />
              </clipPath>
              <marker
                id="node-line-arrow-dir"
                markerWidth="5"
                markerHeight="5"
                refX="3.5"
                refY="2.5"
                orient="auto"
              >
                <path d="M0,0 L5,2.5 L0,5 Z" fill="#bef264" />
              </marker>
            </defs>

            {/* Subtle alignment grid */}
            <g stroke="rgba(255,255,255,0.08)" strokeWidth="0.4">
              <line x1="25" y1="0" x2="25" y2="100" />
              <line x1="50" y1="0" x2="50" y2="100" />
              <line x1="75" y1="0" x2="75" y2="100" />
              <line x1="0" y1="25" x2="100" y2="25" />
              <line x1="0" y1="50" x2="100" y2="50" />
              <line x1="0" y1="75" x2="100" y2="75" />
            </g>

            <g clipPath="url(#node-line-frame-clip)">
              {areaAPolygonPoints && (
                <polygon points={areaAPolygonPoints} fill="rgba(163, 230, 53, 0.20)" />
              )}
              <line
                x1={previewLine.x1 * 100}
                y1={previewLine.y1 * 100}
                x2={previewLine.x2 * 100}
                y2={previewLine.y2 * 100}
                stroke="#facc15"
                strokeWidth="1.6"
              />
              {arrowData && (
                <line
                  x1={arrowData.x1}
                  y1={arrowData.y1}
                  x2={arrowData.x2}
                  y2={arrowData.y2}
                  stroke="#bef264"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  markerEnd="url(#node-line-arrow-dir)"
                />
              )}
            </g>

            {/* Live Tracked Bounding Boxes */}
            {(liveFrame?.boxes ?? []).map((box, idx) => (
              <rect
                key={idx}
                x={box.x * 100}
                y={box.y * 100}
                width={Math.max(2, box.w * 100)}
                height={Math.max(2, box.h * 100)}
                fill={box.pastLine ? 'rgba(163, 230, 53, 0.20)' : 'rgba(250, 204, 21, 0.16)'}
                stroke={box.pastLine ? '#bef264' : '#facc15'}
                strokeWidth="0.9"
                rx="1"
              />
            ))}
          </svg>

          <div className="pointer-events-none absolute top-2.5 left-2.5 px-2.5 py-1 rounded-md bg-black/75 text-[10px] font-mono text-yellow-300">
            Geser garis · {lineOrientation === 'vertical' ? 'X' : 'Y'} = {Math.round(linePosition * 100)}%
          </div>
          <div className="pointer-events-none absolute bottom-2.5 right-2.5 flex items-center gap-1.5 text-[10px] font-mono">
            <span className="px-2 py-0.5 rounded bg-black/65 text-neutral-200 border border-white/10">
              {dirLabels[lineDirection].before}
            </span>
            <span className="px-2 py-0.5 rounded bg-lime-400/25 text-lime-200 border border-lime-400/35">
              {dirLabels[lineDirection].after}
            </span>
          </div>
        </div>

        {/* Orientation, Direction & Position Controls */}
        <div className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
              Orientasi Garis
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSelectOrientation('horizontal')}
                className={`h-9 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  lineOrientation === 'horizontal'
                    ? 'bg-yellow-400 border-yellow-400 text-neutral-950'
                    : 'bg-neutral-50 dark:bg-[#111318] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                }`}
              >
                Horizontal (Mendatar)
              </button>
              <button
                type="button"
                onClick={() => handleSelectOrientation('vertical')}
                className={`h-9 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  lineOrientation === 'vertical'
                    ? 'bg-yellow-400 border-yellow-400 text-neutral-950'
                    : 'bg-neutral-50 dark:bg-[#111318] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                }`}
              >
                Vertical (Tegak)
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1.5">
              Arah Luncur Hitung DOC
            </label>
            {lineOrientation === 'horizontal' ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLineDirection('top_to_bottom');
                    setLineMsg(null);
                  }}
                  className={`h-9 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    lineDirection === 'top_to_bottom'
                      ? 'bg-neutral-900 dark:bg-yellow-400 border-neutral-900 dark:border-yellow-400 text-white dark:text-neutral-950'
                      : 'bg-neutral-50 dark:bg-[#111318] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                  <span>Atas → Bawah</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLineDirection('bottom_to_top');
                    setLineMsg(null);
                  }}
                  className={`h-9 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    lineDirection === 'bottom_to_top'
                      ? 'bg-neutral-900 dark:bg-yellow-400 border-neutral-900 dark:border-yellow-400 text-white dark:text-neutral-950'
                      : 'bg-neutral-50 dark:bg-[#111318] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  <span>Bawah → Atas</span>
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setLineDirection('left_to_right');
                    setLineMsg(null);
                  }}
                  className={`h-9 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    lineDirection === 'left_to_right'
                      ? 'bg-neutral-900 dark:bg-yellow-400 border-neutral-900 dark:border-yellow-400 text-white dark:text-neutral-950'
                      : 'bg-neutral-50 dark:bg-[#111318] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>Kiri → Kanan</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLineDirection('right_to_left');
                    setLineMsg(null);
                  }}
                  className={`h-9 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    lineDirection === 'right_to_left'
                      ? 'bg-neutral-900 dark:bg-yellow-400 border-neutral-900 dark:border-yellow-400 text-white dark:text-neutral-950'
                      : 'bg-neutral-50 dark:bg-[#111318] border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
                  }`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Kanan → Kiri</span>
                </button>
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-medium text-neutral-600 dark:text-neutral-300">
                Posisi Garis ({lineOrientation === 'vertical' ? 'Horizontal X' : 'Vertikal Y'})
              </span>
              <span className="font-mono font-semibold text-yellow-700 dark:text-yellow-400 tabular-nums">
                {Math.round(linePosition * 100)}%
              </span>
            </div>
            <input
              type="range"
              min="0.1"
              max="0.9"
              step="0.01"
              value={linePosition}
              onChange={(e) => {
                setLinePosition(Number(e.target.value));
                setLineMsg(null);
              }}
              className="w-full accent-yellow-500 cursor-pointer"
            />
          </div>

          {lineMsg && (
            <div className="rounded-xl bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-200 dark:border-yellow-900/50 px-3 py-2 text-[11px] font-medium text-yellow-900 dark:text-yellow-200">
              {lineMsg}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSaveLineConfig()}
              disabled={savingLine}
              className="flex-1 h-10 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {savingLine ? 'Menyimpan...' : 'Simpan Garis & Arah'}
            </button>
            <button
              type="button"
              onClick={() => {
                setLineOrientation('horizontal');
                setLineDirection('top_to_bottom');
                setLinePosition(0.55);
                setLineMsg(null);
              }}
              title="Reset ke default (Horizontal 55%, Atas → Bawah)"
              className="h-10 px-3.5 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-neutral-200 dark:hover:bg-neutral-700 text-xs font-semibold text-neutral-700 dark:text-neutral-200 flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Default</span>
            </button>
          </div>
        </div>

        {/* Browser Tracker Status & Node-RED Optimization Note */}
        <div className="space-y-2 pt-1 border-t border-neutral-100 dark:border-neutral-800">
          <div className="flex items-center justify-between text-xs">
            <span className="text-neutral-500 dark:text-neutral-400">Pelacak Browser MOT</span>
            <span className="font-mono font-semibold text-neutral-800 dark:text-neutral-200">
              {trackedBoxes.length > 0
                ? `${trackedBoxes.length} ID aktif · ${dirLabels[lineDirection].short}`
                : liveFrame
                  ? `Aktif · ${dirLabels[lineDirection].short}`
                  : dirLabels[lineDirection].short}
            </span>
          </div>
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Di node <span className="font-mono font-semibold">model</span> Node-RED, biarkan <span className="font-semibold">Assign ID to Object</span>, <span className="font-semibold">Count Object</span>, dan <span className="font-semibold">Draw line for section</span> tidak dicentang agar FPS deteksi YOLO reCamera tetap optimal.
          </p>
        </div>
      </div>
    </div>
  );
}

export function BatchesView({
  batches,
  searchQuery,
  defaultCapacity,
  onChanged,
}: {
  batches: DocBatch[];
  searchQuery: string;
  defaultCapacity: number;
  onChanged: () => Promise<void>;
}) {
  const { apiFetch } = useAuth();
  const [batchCode, setBatchCode] = useState('');
  const [hatcherySource, setHatcherySource] = useState('Prosotan Jalur 1');
  const [strain, setStrain] = useState('Broiler Cobb 500');
  const [targetCount, setTargetCount] = useState(defaultCapacity);
  const [creating, setCreating] = useState(false);

  const filtered = batches.filter((b) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      b.batchCode.toLowerCase().includes(q) ||
      b.hatcherySource.toLowerCase().includes(q) ||
      b.strain.toLowerCase().includes(q)
    );
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiFetch('/api/batches', {
        method: 'POST',
        body: JSON.stringify({
          batchCode,
          hatcherySource,
          strain,
          targetCount: Number(targetCount),
          activate: true,
        }),
      });
      setBatchCode('');
      await onChanged();
    } finally {
      setCreating(false);
    }
  };

  const handleStatus = async (id: number, status: 'active' | 'completed' | 'flagged') => {
    await apiFetch(`/api/batches/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await onChanged();
  };

  const handleDelete = async (id: number) => {
    await apiFetch(`/api/batches/${id}`, { method: 'DELETE' });
    await onChanged();
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleCreate}
        className="rounded-[24px] bg-white dark:bg-[#181b21] p-6 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] grid grid-cols-1 md:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
            Kode Sesi
          </label>
          <input
            type="text"
            value={batchCode}
            onChange={(e) => setBatchCode(e.target.value)}
            placeholder="Otomatis jika kosong"
            className="w-full h-10 px-3 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
            Jalur Prosotan
          </label>
          <input
            type="text"
            value={hatcherySource}
            onChange={(e) => setHatcherySource(e.target.value)}
            className="w-full h-10 px-3 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
            Jenis Ayam
          </label>
          <input
            type="text"
            value={strain}
            onChange={(e) => setStrain(e.target.value)}
            className="w-full h-10 px-3 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-300 mb-1">
            Target Ekor / Sesi
          </label>
          <input
            type="number"
            min={1}
            max={2000}
            value={targetCount}
            onChange={(e) => setTargetCount(Number(e.target.value))}
            className="w-full h-10 px-3 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm tabular-nums"
          />
        </div>
        <button
          type="submit"
          disabled={creating}
          className="h-11 md:h-10 px-4 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{creating ? 'Membuat...' : 'Mulai Sesi Baru'}</span>
        </button>
      </form>

      <div className="rounded-[24px] bg-white dark:bg-[#181b21] p-4 sm:p-6 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)]">
        <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100 mb-4">
          Riwayat Sesi Penghitungan DOC
        </h3>
        {filtered.length === 0 ? (
          <p className="text-sm text-neutral-500 py-8 text-center">
            Belum ada sesi penghitungan tercatat. Mulai sesi baru di atas untuk mencatat hasil hitungan prosotan.
          </p>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="md:hidden space-y-3">
              {filtered.map((b) => (
                <div
                  key={b.id}
                  className="p-4 rounded-2xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200/70 dark:border-neutral-800 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono font-semibold text-sm text-neutral-900 dark:text-neutral-100">
                        {b.batchCode}
                      </div>
                      <div className="text-xs text-neutral-500 mt-0.5">
                        {b.hatcherySource} · {b.strain}
                      </div>
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        b.status === 'active'
                          ? 'text-yellow-700 dark:text-yellow-400'
                          : b.status === 'flagged'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-neutral-500'
                      }`}
                    >
                      {b.status === 'active' ? 'Aktif' : b.status === 'flagged' ? 'Perlu Cek' : 'Selesai'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-1 border-t border-neutral-200/60 dark:border-neutral-800">
                    <div className="text-xs font-mono font-semibold tabular-nums">
                      Total: {b.countedTotal} / {b.targetCount} ekor
                    </div>
                    <div className="flex items-center gap-1">
                      {b.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => void handleStatus(b.id, 'completed')}
                          title="Selesaikan Sesi"
                          className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-neutral-200/60 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-300 cursor-pointer"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleStatus(b.id, 'active')}
                          title="Aktifkan Kembali"
                          className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-neutral-200/60 dark:hover:bg-neutral-800 flex items-center justify-center text-yellow-600 cursor-pointer"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(b.id)}
                        title="Hapus Sesi"
                        className="min-w-[44px] min-h-[44px] rounded-xl hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
                    <th className="py-2.5 pr-4 font-medium">Kode Sesi</th>
                    <th className="py-2.5 px-3 font-medium">Jalur / Jenis</th>
                    <th className="py-2.5 px-3 font-medium text-right">Terhitung / Target</th>
                    <th className="py-2.5 px-3 font-medium text-right">Akurasi</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 pl-3 font-medium text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((b) => (
                    <tr
                      key={b.id}
                      className="border-b border-neutral-100 dark:border-neutral-800/60 hover:bg-neutral-50/70 dark:hover:bg-neutral-800/30"
                    >
                      <td className="py-3 pr-4 font-mono font-semibold text-neutral-900 dark:text-neutral-100">
                        {b.batchCode}
                      </td>
                      <td className="py-3 px-3 text-xs text-neutral-500">
                        {b.hatcherySource} · {b.strain}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums">
                        {b.countedTotal} / {b.targetCount}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {b.avgConfidence > 0 ? `${b.avgConfidence.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-3 px-3 text-xs">
                        <span
                          className={`font-medium ${
                            b.status === 'active'
                              ? 'text-yellow-700 dark:text-yellow-400'
                              : b.status === 'flagged'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-neutral-500'
                          }`}
                        >
                          {b.status === 'active' ? 'Aktif' : b.status === 'flagged' ? 'Perlu Cek' : 'Selesai'}
                        </span>
                      </td>
                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {b.status === 'active' ? (
                            <button
                              type="button"
                              onClick={() => void handleStatus(b.id, 'completed')}
                              title="Selesaikan Sesi"
                              className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300 cursor-pointer"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleStatus(b.id, 'active')}
                              title="Aktifkan Kembali"
                              className="p-1.5 rounded-lg hover:bg-neutral-100 dark:hover:bg-neutral-800 text-yellow-600 cursor-pointer"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDelete(b.id)}
                            title="Hapus Sesi"
                            className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function ThresholdsView({
  config,
  onSaved,
}: {
  config: CameraConfig;
  onSaved: (updated: CameraConfig) => void;
}) {
  const { apiFetch } = useAuth();
  const [confidenceThreshold, setConfidenceThreshold] = useState(config.confidenceThreshold);
  const [targetBoxCapacity, setTargetBoxCapacity] = useState(config.targetBoxCapacity);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    try {
      const updated = await apiFetch<CameraConfig>('/api/camera', {
        method: 'PUT',
        body: JSON.stringify({
          ...config,
          confidenceThreshold: Number(confidenceThreshold),
          targetBoxCapacity: Number(targetBoxCapacity),
        }),
      });
      onSaved(updated);
      setSavedMsg('Pengaturan hitungan dan target sesi prosotan berhasil disimpan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="max-w-2xl rounded-[24px] bg-white dark:bg-[#181b21] p-6 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] space-y-6"
    >
      <div>
        <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
          Pengaturan Hitungan & Target Prosotan DOC
        </h2>
        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
          Atur kepekaan kamera saat mengenali anak ayam yang meluncur serta target hitungan per sesi atau wadah penampung.
        </p>
      </div>

      {savedMsg && (
        <div className="rounded-xl bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-200 dark:border-yellow-900/50 px-3.5 py-2.5 text-xs font-medium text-yellow-900 dark:text-yellow-200">
          {savedMsg}
        </div>
      )}

      <div>
        <div className="flex justify-between text-sm mb-2">
          <span className="font-medium text-neutral-700 dark:text-neutral-200">
            Sensitivitas Deteksi Anak Ayam
          </span>
          <span className="font-mono font-semibold text-yellow-700 dark:text-yellow-400 tabular-nums">
            {Math.round(confidenceThreshold * 100)}%
          </span>
        </div>
        <input
          type="range"
          min="0.15"
          max="0.95"
          step="0.01"
          value={confidenceThreshold}
          onChange={(e) => setConfidenceThreshold(Number(e.target.value))}
          className="w-full accent-yellow-500"
        />
      </div>

      <div>
        <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-200 mb-1.5">
          Target Ekor per Sesi / Wadah Penampung
        </label>
        <input
          type="number"
          min={1}
          max={2000}
          value={targetBoxCapacity}
          onChange={(e) => setTargetBoxCapacity(Number(e.target.value))}
          className="w-48 h-10 px-3.5 rounded-xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 text-sm font-mono tabular-nums"
        />
        <p className="text-xs text-neutral-400 mt-1.5">
          Peringatan otomatis muncul ketika jumlah DOC melewati target sesi ini.
        </p>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="px-6 h-10 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer disabled:opacity-60"
      >
        {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
      </button>
    </form>
  );
}

export function DetectionLogsView({
  snapshots,
  searchQuery,
  onExportCsv,
}: {
  snapshots: DetectionSnapshot[];
  searchQuery: string;
  onExportCsv: () => void;
}) {
  const filtered = snapshots.filter((s) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      s.source.toLowerCase().includes(q) ||
      String(s.totalCount).includes(q) ||
      new Date(s.recordedAt).toLocaleString('id-ID').toLowerCase().includes(q)
    );
  });

  const formatSource = (src: string) => {
    if (src === 'manual_snapshot') return 'Simpan Operator';
    return 'Kamera Otomatis';
  };

  return (
    <div className="rounded-[24px] bg-white dark:bg-[#181b21] p-4 sm:p-6 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)]">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            Riwayat Hitungan Kamera
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Rekaman otomatis dari kamera prosotan saat menghitung DOC maupun hasil simpan operator.
          </p>
        </div>
        <button
          type="button"
          onClick={onExportCsv}
          className="inline-flex items-center gap-1.5 px-4 h-10 sm:h-9 rounded-full bg-yellow-400 hover:bg-yellow-300 text-neutral-950 text-xs font-semibold cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Unduh CSV</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-neutral-500 py-10 text-center">
          Belum ada riwayat hitungan kamera tersimpan.
        </p>
      ) : (
        <>
          {/* Mobile Card List */}
          <div className="md:hidden space-y-2.5">
            {filtered.map((s) => (
              <div
                key={s.id}
                className="p-3.5 rounded-2xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200/70 dark:border-neutral-800 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-neutral-600 dark:text-neutral-300 tabular-nums">
                    {new Date(s.recordedAt).toLocaleString('id-ID')}
                  </span>
                  <span className="font-mono font-semibold text-neutral-900 dark:text-neutral-100 tabular-nums">
                    {s.totalCount} ekor
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-neutral-500 tabular-nums">
                  <span>{formatSource(s.source)}</span>
                  <span>Akurasi {s.avgConfidence.toFixed(0)}% · {s.inferenceMs.toFixed(0)}ms</span>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 text-xs text-neutral-500">
                  <th className="py-2.5 pr-4 font-medium">Waktu</th>
                  <th className="py-2.5 px-3 font-medium">Sumber</th>
                  <th className="py-2.5 px-3 font-medium text-right">Terdeteksi (ekor)</th>
                  <th className="py-2.5 px-3 font-medium text-right">Akurasi</th>
                  <th className="py-2.5 pl-3 font-medium text-right">Kecepatan</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-neutral-100 dark:border-neutral-800/60"
                  >
                    <td className="py-2.5 pr-4 font-mono text-xs text-neutral-600 dark:text-neutral-300 tabular-nums">
                      {new Date(s.recordedAt).toLocaleString('id-ID')}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-neutral-500">{formatSource(s.source)}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                      {s.totalCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {s.avgConfidence.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-xs text-neutral-500 tabular-nums">
                      {s.inferenceMs.toFixed(1)} ms
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
