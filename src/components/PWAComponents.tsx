import React, { useState } from 'react';
import { Download, PlusSquare, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton({
  variant = 'pill',
  onActionComplete,
}: {
  variant?: 'pill' | 'menu' | 'banner';
  onActionComplete?: () => void;
}) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const [dismissedBanner, setDismissedBanner] = useState(false);

  if (isInstalled) return null;
  if (!isInstallable && !isIOS) return null;
  if (variant === 'banner' && dismissedBanner) return null;

  const handleAction = async () => {
    if (isInstallable) {
      await install();
      onActionComplete?.();
    } else if (isIOS) {
      setShowIOSGuide(true);
    }
  };

  return (
    <>
      {variant === 'banner' ? (
        <div className="md:hidden rounded-2xl bg-white dark:bg-[#181b21] border border-yellow-300/80 dark:border-yellow-500/30 px-3.5 py-2.5 shadow-[0_2px_12px_rgba(0,0,0,0.04)] flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#facc15] text-neutral-950 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                Pasang ChickSight di HP
              </div>
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                Buka lebih cepat layaknya aplikasi
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void handleAction()}
              className="px-3.5 h-9 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer"
            >
              Pasang
            </button>
            <button
              type="button"
              onClick={() => setDismissedBanner(true)}
              aria-label="Tutup banner pasang aplikasi"
              className="w-8 h-8 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-400 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : variant === 'menu' ? (
        <button
          type="button"
          onClick={() => void handleAction()}
          className="w-full h-10 rounded-xl bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{isIOS ? 'Pasang di iPhone / iPad' : 'Pasang Aplikasi'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleAction()}
          title="Pasang aplikasi ke layar utama"
          className="hidden sm:inline-flex items-center gap-1.5 h-10 px-3.5 rounded-full bg-white dark:bg-[#181b21] hover:bg-yellow-50 dark:hover:bg-neutral-800 text-neutral-800 dark:text-neutral-100 shadow-[0_2px_10px_rgba(0,0,0,0.03)] border border-neutral-200/70 dark:border-neutral-800 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 text-yellow-600 dark:text-yellow-400" />
          <span>{isIOS ? 'Pasang iOS' : 'Pasang App'}</span>
        </button>
      )}

      {showIOSGuide && (
        <div
          onClick={() => setShowIOSGuide(false)}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-[24px] bg-white dark:bg-[#181b21] p-6 shadow-2xl border border-neutral-200/70 dark:border-neutral-800 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#facc15] text-neutral-950 flex items-center justify-center">
                  <Smartphone className="w-4 h-4" />
                </div>
                <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                  Pasang di iPhone / iPad
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-8 h-8 rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
              <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-neutral-50 dark:bg-[#111318]">
                <Share className="w-4 h-4 text-yellow-600 shrink-0 mt-0.5" />
                <span>
                  1. Ketuk tombol <strong>Bagikan (Share)</strong> di bar browser Safari Anda.
                </span>
              </div>
              <div className="flex items-start gap-2.5 p-3 rounded-2xl bg-neutral-50 dark:bg-[#111318]">
                <PlusSquare className="w-4 h-4 text-yellow-600 shrink-0 mt-0.5" />
                <span>
                  2. Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setShowIOSGuide(false);
                onActionComplete?.();
              }}
              className="w-full h-10 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-16 md:bottom-4 left-4 z-50 flex items-center gap-2 rounded-full bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Mode Offline — Memeriksa koneksi jaringan</span>
    </div>
  );
}
