import React from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Cpu,
  TrendingUp,
} from 'lucide-react';
import type { DailyTrendItem, DetectionSnapshot } from '../types';

interface QuadrantCardProps {
  title: string;
  subtitle: string;
  count: number;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
}

export function QuadrantCard({
  title,
  subtitle,
  count,
  icon,
  active,
  onClick,
}: QuadrantCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left p-4 sm:p-5 rounded-[22px] sm:rounded-[24px] bg-white dark:bg-[#181b21] shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] flex flex-col justify-between min-h-[118px] sm:min-h-[136px] transition-all cursor-pointer border ${
        active
          ? 'border-yellow-400 ring-2 ring-yellow-400/30'
          : 'border-transparent hover:border-yellow-300/60 dark:hover:border-yellow-500/30'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-neutral-500 dark:text-neutral-400 shrink-0">
            {icon}
          </span>
          <div className="min-w-0">
            <div className="text-[12px] sm:text-[13px] font-medium text-neutral-700 dark:text-neutral-200 truncate">
              {title}
            </div>
            <div className="text-[10px] sm:text-[11px] text-neutral-400 truncate">{subtitle}</div>
          </div>
        </div>
      </div>

      <div className="flex items-end justify-between mt-3">
        <div className="flex items-baseline">
          <span className="text-[24px] sm:text-[28px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 tabular-nums leading-none">
            {count}
          </span>
          <span className="text-[11px] sm:text-xs font-medium text-neutral-400 ml-1.5">ekor</span>
        </div>
        <span
          className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
            active
              ? 'bg-yellow-400 text-neutral-950'
              : 'text-neutral-500 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800'
          }`}
        >
          <ArrowUpRight className="w-4 h-4" />
        </span>
      </div>
    </button>
  );
}

export function BatchTrendCard({
  todayTotal,
  dailyTrend,
  onOpenBatches,
}: {
  todayTotal: number;
  dailyTrend: DailyTrendItem[];
  onOpenBatches: () => void;
}) {
  const maxVal = Math.max(
    1,
    ...dailyTrend.flatMap((d) => [d.q1, d.q2, d.q3, d.q4, d.total / 4]),
  );

  return (
    <div className="rounded-[22px] sm:rounded-[24px] bg-white dark:bg-[#181b21] p-4 sm:p-5 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] flex flex-col justify-between min-h-[250px] sm:min-h-[288px]">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[13px] sm:text-[14px] font-medium text-neutral-800 dark:text-neutral-100">
          <TrendingUp className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
          <span>Distribusi Harian 4 Kuadran</span>
        </div>
        <button
          type="button"
          onClick={onOpenBatches}
          aria-label="Lihat semua batch"
          className="w-8 h-8 sm:w-7 sm:h-7 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-500 dark:text-neutral-400 transition-colors cursor-pointer"
        >
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-[28px] sm:text-[32px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 tabular-nums leading-none">
          {todayTotal}
        </span>
        <span className="text-xs font-medium text-neutral-400">ekor terhitung hari ini</span>
      </div>

      {/* 7-day 4-bar capsule clusters (Q1, Q2, Q3, Q4 per day) */}
      <div className="mt-5 sm:mt-6 grid grid-cols-7 gap-1 sm:gap-2 items-end h-[132px] sm:h-[145px]">
        {dailyTrend.map((day, idx) => {
          const bars = [day.q1, day.q2, day.q3, day.q4];
          const hasData = day.total > 0 || day.samples > 0;
          const isToday = idx === dailyTrend.length - 1;
          const shortLabel = day.label.split(' ')[0];

          return (
            <div key={day.date} className="flex flex-col items-center gap-2 h-full justify-end">
              <div className="flex items-end gap-[2px] sm:gap-[3px] h-[102px] sm:h-[112px] w-full justify-center">
                {bars.map((val, bIdx) => {
                  const pct = hasData ? Math.max(14, Math.round((val / maxVal) * 100)) : 22 + ((bIdx * 11 + idx * 7) % 35);
                  return (
                    <div
                      key={bIdx}
                      title={`${day.label} Q${bIdx + 1}: ${val} ekor`}
                      style={{ height: `${pct}%` }}
                      className={`w-1 sm:w-2 rounded-full transition-all duration-300 ${
                        hasData
                          ? isToday
                            ? 'bg-[#eab308]'
                            : 'bg-[#ca8a04]'
                          : 'bg-neutral-200/90 dark:bg-neutral-800'
                      }`}
                    />
                  );
                })}
              </div>
              <span className="text-[10px] sm:text-[11px] text-neutral-400 whitespace-nowrap tabular-nums">
                <span className="sm:hidden">{shortLabel}</span>
                <span className="hidden sm:inline">{day.label}</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TodayThroughputCard({
  todayTotal,
  batchesCount,
  recentSnapshots,
  onOpenLogs,
}: {
  todayTotal: number;
  batchesCount: number;
  recentSnapshots: DetectionSnapshot[];
  onOpenLogs: () => void;
}) {
  const slots = 14;
  const recent = recentSnapshots.slice(-slots);
  const maxTotal = Math.max(1, ...recent.map((s) => s.totalCount));

  return (
    <div className="rounded-[24px] bg-white dark:bg-[#181b21] p-5 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] flex flex-col justify-between">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[14px] font-medium text-neutral-800 dark:text-neutral-100">
          <BarChart3 className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
          <span>Volume Deteksi</span>
        </div>
        <button
          type="button"
          onClick={onOpenLogs}
          aria-label="Buka log deteksi"
          className="w-7 h-7 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-500 dark:text-neutral-400 transition-colors cursor-pointer"
        >
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-2 flex items-end justify-between">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[30px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 tabular-nums leading-none">
            {todayTotal}
          </span>
          <span className="text-xs font-medium text-neutral-400">DOC</span>
        </div>
        <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 tabular-nums">
          Batch: {batchesCount}
        </span>
      </div>

      {/* 14 vertical capsule bars matching Water Flow in reference */}
      <div className="mt-4 grid grid-cols-14 gap-1.5 items-end h-[72px]">
        {Array.from({ length: slots }).map((_, idx) => {
          const offset = slots - recent.length;
          const snap = idx >= offset ? recent[idx - offset] : null;
          const pct = snap
            ? Math.max(18, Math.round((snap.totalCount / maxTotal) * 100))
            : 100;

          return (
            <div
              key={idx}
              title={snap ? `${snap.totalCount} ekor (${new Date(snap.recordedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })})` : 'Kosong'}
              style={{ height: `${pct}%` }}
              className={`w-full rounded-full transition-all duration-300 ${
                snap
                  ? 'bg-[#eab308]'
                  : 'bg-neutral-200/80 dark:bg-neutral-800'
              }`}
            />
          );
        })}
      </div>
    </div>
  );
}

export function InferencePerformanceCard({
  latestMs,
  latestFps,
  latestConf,
  recentSnapshots,
  onOpenThresholds,
}: {
  latestMs: number;
  latestFps: number;
  latestConf: number;
  recentSnapshots: DetectionSnapshot[];
  onOpenThresholds: () => void;
}) {
  const slots = 7;
  const recent = recentSnapshots.slice(-slots);
  const maxMs = Math.max(50, ...recent.map((s) => s.inferenceMs || 0));

  return (
    <div className="rounded-[24px] bg-white dark:bg-[#181b21] p-5 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] flex flex-col justify-between">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[14px] font-medium text-neutral-800 dark:text-neutral-100">
          <Cpu className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
          <span>Kecepatan Kamera</span>
        </div>
        <button
          type="button"
          onClick={onOpenThresholds}
          aria-label="Pengaturan Hitungan"
          className="w-7 h-7 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-500 dark:text-neutral-400 transition-colors cursor-pointer"
        >
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <span className="text-[28px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 tabular-nums leading-none">
            {latestMs > 0 ? latestMs.toFixed(1) : '0'}
          </span>
          <span className="text-xs font-medium text-neutral-400">ms</span>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
          <span>
            Kecepatan: <strong className="text-neutral-800 dark:text-neutral-200">{latestFps > 0 ? latestFps.toFixed(1) : '0'}</strong>
          </span>
          <span>
            Akurasi: <strong className="text-neutral-800 dark:text-neutral-200">{latestConf > 0 ? `${latestConf.toFixed(0)}%` : '—'}</strong>
          </span>
        </div>
      </div>

      {/* 7 grouped capsule columns matching Power Consumption in reference */}
      <div className="mt-4 grid grid-cols-7 gap-2 items-end h-[86px]">
        {Array.from({ length: slots }).map((_, idx) => {
          const offset = slots - recent.length;
          const snap = idx >= offset ? recent[idx - offset] : null;
          const timeLabel = snap
            ? new Date(snap.recordedAt).toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
              })
            : '--:--';

          const h1 = snap ? Math.max(20, Math.round((snap.inferenceMs / maxMs) * 100)) : 28;
          const h2 = snap ? Math.max(20, Math.round(snap.avgConfidence)) : 45;
          const h3 = snap ? Math.max(18, Math.min(100, snap.fps * 3)) : 32;
          const isHighLatency = snap ? snap.inferenceMs > 120 : false;

          return (
            <div key={idx} className="flex flex-col items-center gap-1.5 h-full justify-end">
              <div className="flex items-end gap-[2px] h-[56px] w-full justify-center">
                <div
                  style={{ height: `${h1}%` }}
                  className={`w-1.5 rounded-full ${
                    snap
                      ? isHighLatency
                        ? 'bg-amber-600'
                        : 'bg-[#eab308]'
                      : 'bg-neutral-200 dark:bg-neutral-800'
                  }`}
                />
                <div
                  style={{ height: `${h2}%` }}
                  className={`w-1.5 rounded-full ${
                    snap ? 'bg-[#ca8a04]' : 'bg-neutral-200 dark:bg-neutral-800'
                  }`}
                />
                <div
                  style={{ height: `${h3}%` }}
                  className={`w-1.5 rounded-full ${
                    snap ? 'bg-yellow-300 dark:bg-yellow-500/70' : 'bg-neutral-200 dark:bg-neutral-800'
                  }`}
                />
              </div>
              <span
                className={`text-[10px] font-mono text-neutral-400 tabular-nums ${
                  idx % 2 === 0 ? 'block' : 'hidden sm:block'
                }`}
              >
                {timeLabel}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ConfidenceTimelineCard({
  latestConf,
  recentSnapshots,
  onOpenLogs,
}: {
  latestConf: number;
  recentSnapshots: DetectionSnapshot[];
  onOpenLogs: () => void;
}) {
  const points = recentSnapshots.slice(-16);
  const hasPoints = points.length > 0;
  const width = 280;
  const height = 88;

  const coords = points.map((p, idx) => {
    const x = points.length === 1 ? width / 2 : (idx / (points.length - 1)) * width;
    const clampedConf = Math.max(0, Math.min(100, p.avgConfidence));
    const y = height - (clampedConf / 100) * (height - 14) - 6;
    return { x, y, p };
  });

  const linePath =
    coords.length > 1
      ? coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
      : coords.length === 1
        ? `M 0 ${coords[0].y.toFixed(1)} L ${width} ${coords[0].y.toFixed(1)}`
        : `M 0 ${height - 6} L ${width} ${height - 6}`;

  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`
      : '';

  const latestTime =
    points.length > 0
      ? new Date(points[points.length - 1].recordedAt).toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
        })
      : null;

  return (
    <div className="rounded-[24px] bg-white dark:bg-[#181b21] p-5 shadow-[0_2px_16px_-2px_rgba(0,0,0,0.04)] flex flex-col justify-between flex-1">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[14px] font-medium text-neutral-800 dark:text-neutral-100">
          <Activity className="w-4 h-4 text-neutral-500 dark:text-neutral-400" />
          <span>Akurasi Hitungan</span>
        </div>
        <button
          type="button"
          onClick={onOpenLogs}
          aria-label="Riwayat akurasi"
          className="w-7 h-7 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-500 dark:text-neutral-400 transition-colors cursor-pointer"
        >
          <ArrowUpRight className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-2 flex items-baseline gap-1.5">
        <span className="text-[30px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 tabular-nums leading-none">
          {latestConf > 0 ? latestConf.toFixed(1) : '0.0'}
        </span>
        <span className="text-xs font-medium text-neutral-400">%</span>
      </div>

      <div className="mt-3 relative flex items-end gap-2">
        <div className="flex flex-col justify-between h-[88px] text-[10px] font-mono text-neutral-400 tabular-nums py-0.5">
          <span>100</span>
          <span>50</span>
          <span>0</span>
        </div>

        <div className="relative flex-1 h-[88px]">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="w-full h-full overflow-visible"
          >
            <defs>
              <linearGradient id="yellowAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#eab308" stopOpacity="0.32" />
                <stop offset="100%" stopColor="#eab308" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {hasPoints && <path d={areaPath} fill="url(#yellowAreaGrad)" />}
            <path
              d={linePath}
              fill="none"
              stroke={hasPoints ? '#ca8a04' : '#e5e7eb'}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          {latestTime && (
            <div className="absolute right-1 top-1 px-2 py-0.5 rounded-full bg-[#fde047] text-neutral-950 text-[10px] font-mono font-semibold shadow-sm tabular-nums">
              {latestTime}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
