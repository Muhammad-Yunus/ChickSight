import React from 'react';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

try {
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    registerSW({immediate: true});
  }
} catch {
  // Ignore service worker registration errors on non-HTTPS LAN origins
}

interface ErrorBoundaryState {
  error: Error | null;
}

class AppErrorBoundary extends React.Component<
  {children: React.ReactNode},
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {error: null};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {error};
  }

  private handleReset = () => {
    try {
      localStorage.removeItem('chicksight_nodered_url');
      localStorage.removeItem('chicksight_auth_token');
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen bg-[#f4f5f0] dark:bg-[#0d0f12] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-[24px] bg-white dark:bg-[#181b21] p-6 shadow-lg border border-neutral-200 dark:border-neutral-800 space-y-4">
            <h1 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              ChickSight gagal memuat tampilan
            </h1>
            <p className="text-xs text-neutral-600 dark:text-neutral-400 break-words">
              {this.state.error.message || 'Terjadi kesalahan saat inisialisasi aplikasi.'}
            </p>
            <button
              type="button"
              onClick={this.handleReset}
              className="w-full h-10 rounded-full bg-[#facc15] hover:bg-[#fde047] text-neutral-950 text-xs font-semibold cursor-pointer"
            >
              Reset Cache Jaringan &amp; Muat Ulang
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>,
);
