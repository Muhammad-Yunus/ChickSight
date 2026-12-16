import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Camera,
  Minimize2,
  Save,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  configToCountingLine,
  getLineCountingNormal,
  normalizeLineDirection,
} from '../lib/yoloParser';
import type {
  CameraConfig,
  CountingLine,
  DetectedBox,
  DocBatch,
  LineDirection,
  LiveDetectionState,
} from '../types';

interface LiveCameraHeroProps {
  config: CameraConfig;
  activeBatch: DocBatch | null;
  liveFrame: LiveDetectionState | null;
  sessionCrossedCount: number;
  wsConnected: boolean;
  directWsConnected: boolean;
  onSaveSnapshot: () => Promise<void>;
  onOpenCameraSetup: () => void;
  savingSnapshot: boolean;
}

export function LiveCameraHero({
  config,
  activeBatch,
  liveFrame,
  sessionCrossedCount,
  wsConnected,
  directWsConnected,
  onSaveSnapshot,
  onOpenCameraSetup,
  savingSnapshot,
}: LiveCameraHeroProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mjpegError, setMjpegError] = useState(false);
  const [mjpegLoaded, setMjpegLoaded] = useState(false);
  const [imgNaturalSize, setImgNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [gaugeCollapsed, setGaugeCollapsed] = useState(false);

  const frameCount = liveFrame?.totalCount ?? 0;
  const totalCount = sessionCrossedCount;
  const targetCapacity = activeBatch?.targetCount ?? config.targetBoxCapacity ?? 100;
  const fillPercent =
    targetCapacity > 0 ? Math.min(100, Math.round((totalCount / targetCapacity) * 100)) : 0;

  const densityLabel =
    totalCount === 0
      ? frameCount > 0
        ? 'Belum Lewat Garis'
        : 'Menunggu Deteksi'
      : totalCount > targetCapacity
        ? 'Melebihi Target'
        : totalCount >= targetCapacity
          ? 'Target Tercapai'
          : 'Menghitung DOC';

  const hasMjpeg = Boolean(config.mjpegUrl && !mjpegError);
  const hasWsImage = Boolean(liveFrame?.imageBase64);
  const hasAnyVideo = hasWsImage || hasMjpeg;
  const isStreamActive = directWsConnected || wsConnected || (hasMjpeg && mjpegLoaded);
  const effectiveDirection: LineDirection = normalizeLineDirection(
    config.lineDirection,
    config.lineOrientation,
  );
  const configuredLine = configToCountingLine(config);
  const activeLines: CountingLine[] = [configuredLine];

  useEffect(() => {
    setMjpegError(false);
    setMjpegLoaded(false);
  }, [config.mjpegUrl]);

  // Draw counting lines from Node-RED model node (data.lines) + DOC bounding boxes (#trackId)
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.floor(rect.width));
      const h = Math.max(1, Math.floor(rect.height));

      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const mediaW = liveFrame?.frameWidth || imgNaturalSize?.w || w;
      const mediaH = liveFrame?.frameHeight || imgNaturalSize?.h || h;
      const hasMediaRatio = Boolean(liveFrame?.frameWidth || imgNaturalSize);
      const scale = hasMediaRatio ? Math.min(w / mediaW, h / mediaH) : 1;
      const drawW = hasMediaRatio ? mediaW * scale : w;
      const drawH = hasMediaRatio ? mediaH * scale : h;
      const offsetX = (w - drawW) / 2;
      const offsetY = (h - drawH) / 2;

      const lines: CountingLine[] = [configToCountingLine(config)];

      // Clip half-plane shading & line drawing strictly inside the active video area
      ctx.save();
      ctx.beginPath();
      ctx.rect(offsetX, offsetY, drawW, drawH);
      ctx.clip();

      const dirLabels: Record<LineDirection, { before: string; after: string }> = {
        top_to_bottom: { before: 'Atas · Masuk', after: 'Bawah · Hitung ↓' },
        bottom_to_top: { before: 'Bawah · Masuk', after: 'Atas · Hitung ↑' },
        left_to_right: { before: 'Kiri · Masuk', after: 'Kanan · Hitung →' },
        right_to_left: { before: 'Kanan · Masuk', after: 'Kiri · Hitung ←' },
      };

      lines.forEach((line, idx) => {
        const x1 = offsetX + line.x1 * drawW;
        const y1 = offsetY + line.y1 * drawH;
        const x2 = offsetX + line.x2 * drawW;
        const y2 = offsetY + line.y2 * drawH;

        const dx = x2 - x1;
        const dy = y2 - y1;
        const len = Math.hypot(dx, dy);

        if (len > 2) {
          const ux = dx / len;
          const uy = dy / len;
          const { nx, ny } = getLineCountingNormal(line, effectiveDirection);
          const span = Math.max(drawW, drawH) * 2.5;

          // Subtle counted-zone highlight aligned to configured chute direction
          ctx.fillStyle = idx === 0 ? 'rgba(163, 230, 53, 0.13)' : 'rgba(250, 204, 21, 0.08)';
          ctx.beginPath();
          ctx.moveTo(x1 - ux * span, y1 - uy * span);
          ctx.lineTo(x2 + ux * span, y2 + uy * span);
          ctx.lineTo(x2 + ux * span + nx * span, y2 + uy * span + ny * span);
          ctx.lineTo(x1 - ux * span + nx * span, y1 - uy * span + ny * span);
          ctx.closePath();
          ctx.fill();

          if (idx === 0) {
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;
            ctx.font = '600 10px "JetBrains Mono", monospace';

            // Directional crossing arrow across counting line
            const arrowStartX = mx - nx * 10;
            const arrowStartY = my - ny * 10;
            const arrowEndX = mx + nx * 16;
            const arrowEndY = my + ny * 16;
            const headLen = 6;
            const angle = Math.atan2(arrowEndY - arrowStartY, arrowEndX - arrowStartX);

            ctx.save();
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.8)';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(arrowStartX, arrowStartY);
            ctx.lineTo(arrowEndX, arrowEndY);
            ctx.moveTo(arrowEndX, arrowEndY);
            ctx.lineTo(
              arrowEndX - headLen * Math.cos(angle - Math.PI / 6),
              arrowEndY - headLen * Math.sin(angle - Math.PI / 6),
            );
            ctx.moveTo(arrowEndX, arrowEndY);
            ctx.lineTo(
              arrowEndX - headLen * Math.cos(angle + Math.PI / 6),
              arrowEndY - headLen * Math.sin(angle + Math.PI / 6),
            );
            ctx.stroke();

            ctx.strokeStyle = '#bef264';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(arrowStartX, arrowStartY);
            ctx.lineTo(arrowEndX, arrowEndY);
            ctx.moveTo(arrowEndX, arrowEndY);
            ctx.lineTo(
              arrowEndX - headLen * Math.cos(angle - Math.PI / 6),
              arrowEndY - headLen * Math.sin(angle - Math.PI / 6),
            );
            ctx.moveTo(arrowEndX, arrowEndY);
            ctx.lineTo(
              arrowEndX - headLen * Math.cos(angle + Math.PI / 6),
              arrowEndY - headLen * Math.sin(angle + Math.PI / 6),
            );
            ctx.stroke();
            ctx.restore();

            const drawTag = (text: string, centerX: number, centerY: number, color: string) => {
              const tw = ctx.measureText(text).width + 10;
              const tx = Math.min(offsetX + drawW - tw - 8, Math.max(offsetX + 8, centerX - tw / 2));
              const ty = Math.min(offsetY + drawH - 10, Math.max(offsetY + 52, centerY));
              ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
              ctx.beginPath();
              ctx.roundRect(tx, ty - 11, tw, 16, 4);
              ctx.fill();
              ctx.fillStyle = color;
              ctx.fillText(text, tx + 5, ty);
            };

            const tag = dirLabels[effectiveDirection];
            drawTag(tag.before, mx - nx * 24, my - ny * 24, '#e5e7eb');
            drawTag(tag.after, mx + nx * 30, my + ny * 30, '#bef264');
          }
        }

        // Crisp counting line from Node-RED model node
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
        ctx.lineWidth = 4.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Endpoint handles inset slightly so edge-to-edge lines remain cleanly visible
        for (const [rawPx, rawPy] of [
          [x1, y1],
          [x2, y2],
        ]) {
          const px = Math.min(offsetX + drawW - 5, Math.max(offsetX + 5, rawPx));
          const py = Math.min(offsetY + drawH - 5, Math.max(offsetY + 5, rawPy));
          ctx.fillStyle = '#18181b';
          ctx.beginPath();
          ctx.arc(px, py, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      });

      ctx.restore();

      // Draw bounding boxes aligned to exact video rectangle
      const boxes: DetectedBox[] = liveFrame?.boxes ?? [];
      for (const box of boxes) {
        const bx = offsetX + box.x * drawW;
        const by = offsetY + box.y * drawH;
        const bw = Math.max(8, box.w * drawW);
        const bh = Math.max(8, box.h * drawH);

        ctx.strokeStyle = box.pastLine ? '#bef264' : '#facc15';
        ctx.lineWidth = box.pastLine ? 2.5 : 2;
        ctx.fillStyle = box.pastLine ? 'rgba(163, 230, 53, 0.16)' : 'rgba(250, 204, 21, 0.1)';
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 4);
        ctx.fill();
        ctx.stroke();

        const confPct = Math.round(box.conf * 100);
        const tagText = box.trackId !== undefined ? `#${box.trackId} ${confPct}%` : `${confPct}%`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tagText).width + 8;
        ctx.fillStyle = box.pastLine ? '#bef264' : '#facc15';
        ctx.fillRect(bx, Math.max(offsetY, by - 16), tw, 16);
        ctx.fillStyle = '#09090b';
        ctx.fillText(tagText, bx + 4, Math.max(offsetY + 11, by - 4));
      }

      ctx.restore();
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(container);
    return () => observer.disconnect();
  }, [liveFrame, imgNaturalSize, config, effectiveDirection]);

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const arcSpan = circumference * (260 / 360);
  const progressLen = (arcSpan * fillPercent) / 100;

  return (
    <div
      ref={containerRef}
      className="relative rounded-[24px] sm:rounded-[28px] overflow-hidden bg-[#14171c] min-h-[268px] sm:min-h-[340px] lg:min-h-[374px] shadow-[0_6px_28px_-6px_rgba(0,0,0,0.09)] select-none flex flex-col justify-between"
    >
      {/* Underlying live video feed */}
      {hasWsImage ? (
        <img
          src={liveFrame?.imageBase64}
          alt="Tampilan Kamera Prosotan DOC"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth && img.naturalHeight) {
              setImgNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            }
          }}
          className="absolute inset-0 w-full h-full object-contain"
        />
      ) : hasMjpeg ? (
        <img
          src={config.mjpegUrl}
          alt="Tampilan Video Kamera Prosotan DOC"
          onLoad={(e) => {
            setMjpegLoaded(true);
            const img = e.currentTarget;
            if (img.naturalWidth && img.naturalHeight) {
              setImgNaturalSize({ w: img.naturalWidth, h: img.naturalHeight });
            }
          }}
          onError={() => setMjpegError(true)}
          className="absolute inset-0 w-full h-full object-contain"
        />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(circle at 50% 25%, rgba(250, 204, 21, 0.08), transparent 55%), linear-gradient(to right, rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.03) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 32px 32px, 32px 32px',
          }}
        />
      )}

      {/* Subtle top & bottom gradient scrims for legibility */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/60 pointer-events-none" />

      {/* Chute Counting Line (from Node-RED) + Bounding Box Canvas */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 w-full h-full pointer-events-none"
      />

      {/* Top Overlay Controls */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
          <div className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 min-h-[36px] rounded-full bg-black/55 backdrop-blur-md text-[11px] sm:text-xs font-medium text-white border border-white/10 truncate max-w-[180px] sm:max-w-none">
            {isStreamActive ? (
              <Wifi className="w-3.5 h-3.5 text-yellow-400 shrink-0" />
            ) : (
              <WifiOff className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
            )}
            <span className="truncate">
              {directWsConnected || (wsConnected && liveFrame)
                ? 'Kamera Terhubung'
                : hasMjpeg && mjpegLoaded
                  ? 'Kamera Aktif'
                  : `${config.name} · Siap`}
            </span>
          </div>

          {activeBatch && (
            <div className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/55 backdrop-blur-md text-xs font-mono text-yellow-300 border border-white/10">
              <span>{activeBatch.batchCode}</span>
            </div>
          )}

          {liveFrame && (
            <div className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-full bg-yellow-400/90 text-neutral-950 text-[11px] font-mono font-semibold">
              <span>Di layar: {frameCount}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {liveFrame && (
            <button
              type="button"
              onClick={() => void onSaveSnapshot()}
              disabled={savingSnapshot}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 min-h-[36px] rounded-full bg-yellow-400 hover:bg-yellow-300 text-neutral-950 text-xs font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{savingSnapshot ? 'Simpan...' : 'Simpan'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenCameraSetup}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md text-xs font-medium text-white border border-white/10 transition-colors cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5 text-yellow-400" />
            <span className="hidden sm:inline">Hubungkan Kamera</span>
            <span className="sm:hidden">Kamera</span>
          </button>
        </div>
      </div>

      {/* Centered Floating Glass Gauge Card */}
      {!gaugeCollapsed ? (
        <div className="relative z-10 flex items-center justify-center py-2 sm:py-4 px-4">
          <div className="w-[184px] sm:w-[228px] rounded-[20px] sm:rounded-[24px] bg-white/90 dark:bg-[#181b21]/92 backdrop-blur-md p-3.5 sm:p-5 shadow-[0_14px_40px_rgba(0,0,0,0.18)] border border-white/50 dark:border-white/10">
            <div className="flex items-center justify-between mb-1 sm:mb-2">
              <div className="flex items-center gap-1.5 text-xs sm:text-[13px] font-semibold text-neutral-800 dark:text-neutral-100">
                <Sparkles className="w-3.5 h-3.5 text-yellow-500" />
                <span>DOC Prosotan</span>
              </div>
              <button
                type="button"
                onClick={() => setGaugeCollapsed(true)}
                title="Perkecil overlay ke sudut"
                className="w-7 h-7 sm:w-6 sm:h-6 rounded-full bg-neutral-100 dark:bg-neutral-800 hover:bg-yellow-100 dark:hover:bg-neutral-700 flex items-center justify-center text-neutral-600 dark:text-neutral-300 transition-colors cursor-pointer"
              >
                <Minimize2 className="w-3 h-3" />
              </button>
            </div>

            <div className="relative flex flex-col items-center justify-center pt-1">
              <svg
                width="148"
                height="122"
                viewBox="0 0 148 122"
                className="w-[118px] h-[98px] sm:w-[148px] sm:h-[122px] overflow-visible"
              >
                <g transform="translate(74, 72) rotate(140)">
                  <circle
                    r={radius}
                    fill="none"
                    stroke="currentColor"
                    className="text-neutral-200 dark:text-neutral-700/80"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={`${arcSpan} ${circumference}`}
                  />
                  <circle
                    r={radius}
                    fill="none"
                    stroke="#eab308"
                    strokeWidth="10"
                    strokeLinecap="round"
                    strokeDasharray={`${progressLen} ${circumference}`}
                    className="transition-all duration-300"
                  />
                </g>
              </svg>

              <div className="absolute inset-0 flex flex-col items-center justify-center pt-2 sm:pt-3">
                <span className="text-[25px] sm:text-[31px] font-bold tracking-tight text-neutral-900 dark:text-white tabular-nums leading-none">
                  {fillPercent}%
                </span>
                <span className="text-[10px] sm:text-[11px] font-medium text-neutral-500 dark:text-neutral-400 mt-1 sm:mt-1.5">
                  {densityLabel}
                </span>
                <span className="text-[10px] sm:text-[11px] font-mono font-semibold text-yellow-700 dark:text-yellow-400 mt-0.5 tabular-nums">
                  {totalCount} / {targetCapacity}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="relative z-10 flex justify-end px-3 pb-3 sm:px-4 sm:pb-4">
          <button
            type="button"
            onClick={() => setGaugeCollapsed(false)}
            className="flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-2xl bg-white/92 dark:bg-[#181b21]/92 backdrop-blur-md shadow-lg border border-white/50 dark:border-white/10 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-yellow-500" />
            <span className="text-xs sm:text-sm font-bold tabular-nums text-neutral-900 dark:text-white">
              {totalCount}/{targetCapacity} ({fillPercent}%)
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-neutral-500" />
          </button>
        </div>
      )}

      {/* Missing Video Frame or Unconnected Camera Helper Bar */}
      {liveFrame?.missingImage ? (
        <div className="relative z-10 px-3 sm:px-4 pb-3 sm:pb-4 flex items-center justify-between gap-3">
          <p className="text-[11px] sm:text-xs text-yellow-200/90 leading-snug">
            Kamera terhubung dalam mode deteksi cepat ({activeLines.length > 0 ? 'pelacak browser aktif' : 'siap'}). Aktifkan Base64 image output atau stream MJPEG jika ingin menampilkan gambar video.
          </p>
        </div>
      ) : !hasAnyVideo && !liveFrame ? (
        <div className="relative z-10 px-3 sm:px-4 pb-3 sm:pb-4 flex items-center justify-between gap-3">
          <p className="text-[11px] sm:text-xs text-neutral-300 leading-snug">
            Belum ada kamera terhubung. Ketuk 'Hubungkan Kamera' untuk memindai kamera prosotan di Wi-Fi atau Mode AP.
          </p>
        </div>
      ) : null}
    </div>
  );
}
