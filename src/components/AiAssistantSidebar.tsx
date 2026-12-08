import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Camera,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { LiveDetectionState } from '../types';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  attachedFrame?: boolean;
}

interface AiAssistantSidebarProps {
  open: boolean;
  onClose: () => void;
  liveFrame: LiveDetectionState | null;
}

const QUICK_PROMPTS = [
  'Cek keseimbangan 4 kuadran DOC saat ini',
  'Evaluasi kepadatan dan potensi ayam menumpuk',
  'Ringkas hasil hitungan kamera terbaru',
];

export function AiAssistantSidebar({
  open,
  onClose,
  liveFrame,
}: AiAssistantSidebarProps) {
  const { apiFetch } = useAuth();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [includeFrame, setIncludeFrame] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, open]);

  if (!open) return null;

  const sendQuestion = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed || loading) return;

    const hasFrame = Boolean(includeFrame && liveFrame?.imageBase64);
    const userMsg: ChatMessage = {
      id: `${Date.now()}-u`,
      role: 'user',
      text: trimmed,
      timestamp: new Date().toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      attachedFrame: hasFrame,
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setError(null);
    setLoading(true);

    try {
      const res = await apiFetch<{ analysis: string }>('/api/ai/analyze', {
        method: 'POST',
        body: JSON.stringify({
          question: trimmed,
          liveCounts: liveFrame
            ? {
                totalCount: liveFrame.totalCount,
                q1: liveFrame.q1Count,
                q2: liveFrame.q2Count,
                q3: liveFrame.q3Count,
                q4: liveFrame.q4Count,
                avgConfidence: liveFrame.avgConfidence,
              }
            : null,
          frameBase64: hasFrame ? liveFrame?.imageBase64 : null,
        }),
      });

      const assistantMsg: ChatMessage = {
        id: `${Date.now()}-a`,
        role: 'assistant',
        text: res.analysis,
        timestamp: new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal terhubung ke AI Assistant');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendQuestion(input);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendQuestion(input);
    }
  };

  return (
    <>
      {/* Mobile / Tablet backdrop */}
      <div
        onClick={onClose}
        className="lg:hidden fixed inset-0 z-40 bg-black/45 backdrop-blur-xs"
      />

      {/* Desktop: docked right sidebar chat window | Mobile: bottom sheet drawer */}
      <aside
        aria-label="AI Assistant Chat"
        className="fixed inset-x-0 bottom-0 top-16 z-50 lg:static lg:z-auto lg:w-[360px] xl:w-[390px] lg:shrink-0 lg:h-[calc(100vh-112px)] lg:sticky lg:top-6 rounded-t-[28px] lg:rounded-[28px] bg-white dark:bg-[#181b21] shadow-[0_-8px_32px_rgba(0,0,0,0.12)] lg:shadow-[0_4px_24px_-4px_rgba(0,0,0,0.06)] border border-neutral-200/70 dark:border-neutral-800 flex flex-col overflow-hidden"
      >
        {/* Mobile sheet drag handle */}
        <div className="lg:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700" />
        </div>

        {/* Sidebar Chat Header */}
        <div className="px-5 py-3.5 border-b border-neutral-100 dark:border-neutral-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#facc15] text-neutral-950 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                AI Inspector DOC
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                Asisten pemantauan kepadatan &amp; sebaran 4 kuadran
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMessages([]);
                  setError(null);
                }}
                title="Bersihkan percakapan"
                className="min-w-[40px] min-h-[40px] lg:min-w-[32px] lg:min-h-[32px] rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-500 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup AI Assistant"
              className="min-w-[44px] min-h-[44px] lg:min-w-[32px] lg:min-h-[32px] rounded-full hover:bg-neutral-100 dark:hover:bg-neutral-800 flex items-center justify-center text-neutral-600 dark:text-neutral-300 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Chat Messages Stream */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto p-4 space-y-3.5"
        >
          {messages.length === 0 ? (
            <div className="h-full flex flex-col justify-center items-center text-center px-3 py-6 space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-yellow-100 dark:bg-yellow-950/40 text-yellow-700 dark:text-yellow-400 flex items-center justify-center">
                <Bot className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  Tanyakan Kondisi Kardus DOC
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Asisten membaca hitungan kuadran Q1–Q4, batch aktif, dan frame kamera terbaru secara langsung.
                </p>
              </div>
              <div className="w-full space-y-2 pt-1">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendQuestion(prompt)}
                    className="w-full text-left px-3.5 py-2.5 min-h-[44px] rounded-2xl bg-neutral-50 dark:bg-[#111318] hover:bg-yellow-50 dark:hover:bg-yellow-950/20 border border-neutral-200/70 dark:border-neutral-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 transition-colors cursor-pointer"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${
                  m.role === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                    m.role === 'user'
                      ? 'bg-[#facc15] text-neutral-950 font-medium rounded-br-sm'
                      : 'bg-neutral-100 dark:bg-[#111318] text-neutral-800 dark:text-neutral-200 border border-neutral-200/60 dark:border-neutral-800 rounded-bl-sm'
                  }`}
                >
                  {m.text}
                </div>
                <div className="flex items-center gap-1.5 mt-1 px-1 text-[10px] font-mono text-neutral-400">
                  <span>{m.timestamp}</span>
                  {m.attachedFrame && (
                    <span>· +Frame</span>
                  )}
                </div>
              </div>
            ))
          )}

          {loading && (
            <div className="flex items-start">
              <div className="rounded-2xl rounded-bl-sm bg-neutral-100 dark:bg-[#111318] px-3.5 py-2.5 text-xs text-neutral-500">
                Sedang menganalisis data kamera...
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 p-3 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className="p-3.5 border-t border-neutral-100 dark:border-neutral-800 bg-white dark:bg-[#181b21] space-y-2.5 shrink-0 pb-[calc(0.875rem+env(safe-area-inset-bottom))] lg:pb-3.5"
        >
          {liveFrame?.imageBase64 && (
            <div className="flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => setIncludeFrame((v) => !v)}
                className={`inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer ${
                  includeFrame
                    ? 'text-yellow-700 dark:text-yellow-400'
                    : 'text-neutral-400'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>
                  {includeFrame
                    ? 'Sertakan foto kamera aktif'
                    : 'Foto kamera tidak disertakan'}
                </span>
              </button>
            </div>
          )}

          <div className="flex items-end gap-2">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Tulis pertanyaan tentang kuadran DOC..."
              className="flex-1 resize-none rounded-2xl bg-neutral-50 dark:bg-[#111318] border border-neutral-200 dark:border-neutral-800 px-3.5 py-2.5 text-xs text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-yellow-400"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="Kirim pesan"
              className="w-11 h-11 rounded-full bg-[#facc15] hover:bg-[#fde047] disabled:opacity-50 text-neutral-950 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </form>
      </aside>
    </>
  );
}
