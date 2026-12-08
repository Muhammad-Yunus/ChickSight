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
import type {
  CameraConfig,
  DetectedBox,
  DocBatch,
  LiveDetectionState,
} from '../types';

interface LiveCameraHeroProps {
  config: CameraConfig;
  activeBatch: DocBatch | null;
  liveFrame: LiveDetectionState | null;
  wsConnected: boolean;
  directWsConnected: boolean;
  selectedQuadrant: 'Q1' | 'Q2' | 'Q3' | 'Q4' | null;
  onSelectQuadrant: (q: 'Q1' | 'Q2' | 'Q3' | 'Q4' | null) => void;
  onSaveSnapshot: () => Promise<void>;
  onOpenCameraSetup: () => void;
  savingSnapshot: boolean;
}

export function LiveCameraHero({
  config,
  activeBatch,
  liveFrame,
  wsConnected,
  directWsConnected,
  selectedQuadrant,
  onSelectQuadrant,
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

  const totalCount = liveFrame?.totalCount ?? activeBatch?.countedTotal ?? 0;
  const targetCapacity = activeBatch?.targetCount ?? config.targetBoxCapacity ?? 100;
  const fillPercent =
    targetCapacity > 0 ? Math.min(100, Math.round((totalCount / targetCapacity) * 100)) : 0;

  const densityLabel =
    totalCount === 0
      ? 'Menunggu Deteksi'
      : totalCount > targetCapacity
        ? 'Melebihi Kapasitas'
        : fillPercent >= 80
          ? 'Kepadatan Optimal'
          : 'Pengisian Berjalan';

  const hasMjpeg = Boolean(config.mjpegUrl && !mjpegError);
  const hasWsImage = Boolean(liveFrame?.imageBase64);
  const hasAnyVideo = hasWsImage || hasMjpeg;
  const isStreamActive = directWsConnected || wsConnected || (hasMjpeg && mjpegLoaded);

  useEffect(() => {
    setMjpegError(false);
    setMjpegLoaded(false);
  }, [config.mjpegUrl]);

  // Draw 4-quadrant DOC box overlay + bounding boxes aligned to actual video aspect ratio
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

      // Compute exact object-contain video rectangle so boxes never drift from image
      const mediaW = liveFrame?.frameWidth || imgNaturalSize?.w || w;
      const mediaH = liveFrame?.frameHeight || imgNaturalSize?.h || h;
      const hasMediaRatio = Boolean(liveFrame?.frameWidth || imgNaturalSize);
      const scale = hasMediaRatio ? Math.min(w / mediaW, h / mediaH) : 1;
      const drawW = hasMediaRatio ? mediaW * scale : w;
      const drawH = hasMediaRatio ? mediaH * scale : h;
      const offsetX = (w - drawW) / 2;
      const offsetY = (h - drawH) / 2;

      const sx = offsetX + Math.round(config.splitX * drawW);
      const sy = offsetY + Math.round(config.splitY * drawH);

      // Highlight selected quadrant if user clicked a quadrant card
      if (selectedQuadrant) {
        ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
        if (selectedQuadrant === 'Q1') ctx.fillRect(offsetX, offsetY, sx - offsetX, sy - offsetY);
        if (selectedQuadrant === 'Q2') ctx.fillRect(sx, offsetY, offsetX + drawW - sx, sy - offsetY);
        if (selectedQuadrant === 'Q3') ctx.fillRect(offsetX, sy, sx - offsetX, offsetY + drawH - sy);
        if (selectedQuadrant === 'Q4') ctx.fillRect(sx, sy, offsetX + drawW - sx, offsetY + drawH - sy);
      }

      // 4-Quadrant DOC cardboard box divider crosshairs
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);

      ctx.beginPath();
      ctx.moveTo(sx, offsetY);
      ctx.lineTo(sx, offsetY + drawH);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(offsetX, sy);
      ctx.lineTo(offsetX + drawW, sy);
      ctx.stroke();
      ctx.setLineDash([]);

      // Quadrant subtle labels inside corners
      const qCounts = {
        Q1: liveFrame?.q1Count ?? activeBatch?.q1Count ?? 0,
        Q2: liveFrame?.q2Count ?? activeBatch?.q2Count ?? 0,
        Q3: liveFrame?.q3Count ?? activeBatch?.q3Count ?? 0,
        Q4: liveFrame?.q4Count ?? activeBatch?.q4Count ?? 0,
      };

      const isMobileCanvas = w < 480;
      const topBadgeY = offsetY + (isMobileCanvas ? 50 : 58);
      const labelPositions: Array<{ id: 'Q1' | 'Q2' | 'Q3' | 'Q4'; x: number; y: number }> = [
        { id: 'Q1', x: offsetX + 10, y: topBadgeY },
        { id: 'Q2', x: sx + 10, y: topBadgeY },
        { id: 'Q3', x: offsetX + 10, y: sy + 22 },
        { id: 'Q4', x: sx + 10, y: sy + 22 },
      ];

      ctx.font = '600 11px "JetBrains Mono", monospace';
      for (const pos of labelPositions) {
        const text = `${pos.id}: ${qCounts[pos.id]}`;
        const metrics = ctx.measureText(text);
        const bw = metrics.width + 14;
        ctx.fillStyle =
          selectedQuadrant === pos.id
            ? 'rgba(250, 204, 21, 0.92)'
            : 'rgba(15, 23, 42, 0.62)';
        ctx.beginPath();
        ctx.roundRect(pos.x, pos.y - 14, bw, 20, 6);
        ctx.fill();

        ctx.fillStyle = selectedQuadrant === pos.id ? '#09090b' : '#fef08a';
        ctx.fillText(text, pos.x + 7, pos.y);
      }

      // Draw bounding boxes aligned to exact video rectangle
      const boxes: DetectedBox[] = liveFrame?.boxes ?? [];
      for (const box of boxes) {
        if (selectedQuadrant && box.quadrant !== selectedQuadrant) {
          continue;
        }
        const bx = offsetX + box.x * drawW;
        const by = offsetY + box.y * drawH;
        const bw = Math.max(8, box.w * drawW);
        const bh = Math.max(8, box.h * drawH);

        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2;
        ctx.fillStyle = 'rgba(250, 204, 21, 0.12)';
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, bh, 4);
        ctx.fill();
        ctx.stroke();

        const confPct = Math.round(box.conf * 100);
        const tagText = box.trackId !== undefined ? `#${box.trackId} ${confPct}%` : `${confPct}%`;
        ctx.font = '600 10px "JetBrains Mono", monospace';
        const tw = ctx.measureText(tagText).width + 8;
        ctx.fillStyle = '#facc15';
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
  }, [config.splitX, config.splitY, liveFrame, activeBatch, selectedQuadrant, imgNaturalSize]);

  // SVG Radial Arc Math (260 degree arc)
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
          alt="Tampilan Kamera DOC Langsung"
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
          alt="Tampilan Video Kamera DOC"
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
              'radial-gradient(circle at 30% 25%, rgba(250, 204, 21, 0.08), transparent 55%), linear-gradient(to right, rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.03) 1px, transparent 1px)',
            backgroundSize: '100% 100%, 32px 32px, 32px 32px',
          }}
        />
      )}

      {/* Subtle top & bottom gradient scrims for legibility */}
      <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/60 pointer-events-none" />

      {/* 4-Quadrant + YOLO Bounding Box Canvas */}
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

          {selectedQuadrant && (
            <button
              type="button"
              onClick={() => onSelectQuadrant(null)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] rounded-full bg-yellow-400 text-neutral-950 text-xs font-semibold cursor-pointer"
            >
              {selectedQuadrant} ×
            </button>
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

      {/* Centered Floating Glass Gauge Card (Exact match to Harvest AI 85% card in reference) */}
      {!gaugeCollapsed ? (
        <div className="relative z-10 flex items-center justify-center py-2 sm:py-4 px-4">
          <div className="w-[184px] sm:w-[228px] rounded-[20px] sm:rounded-[24px] bg-white/90 dark:bg-[#181b21]/92 backdrop-blur-md p-3.5 sm:p-5 shadow-[0_14px_40px_rgba(0,0,0,0.18)] border border-white/50 dark:border-white/10">
            <div className="flex items-center justify-between mb-1 sm:mb-2">
              <div className="flex items-center gap-1.5 text-xs sm:text-[13px] font-semibold text-neutral-800 dark:text-neutral-100">
                <Sparkles className="w-3.5 h-3.5 text-yellow-500" />
                <span>DOC Counter</span>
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

      {/* Honest Offline / Missing Image Helper Bar */}
      {liveFrame?.missingImage ? (
        <div className="relative z-10 px-3 sm:px-4 pb-3 sm:pb-4 flex items-center justify-between gap-3">
          <p className="text-[11px] sm:text-xs text-yellow-200/90 leading-snug">
            Kamera terhubung dan menghitung otomatis, namun preview gambar belum aktif di kamera (aktifkan mode debug tampilan pada perangkat kamera).
          </p>
        </div>
      ) : !hasAnyVideo && !liveFrame ? (
        <div className="relative z-10 px-3 sm:px-4 pb-3 sm:pb-4 flex items-center justify-between gap-3">
          <p className="text-[11px] sm:text-xs text-neutral-300 leading-snug">
            Belum ada kamera terhubung. Ketuk 'Hubungkan Kamera' untuk memindai kamera di Wi-Fi atau Mode AP.
          </p>
        </div>
      ) : null}
    </div>
  );
}
