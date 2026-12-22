import React, { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert, MessageSquare, Trash2, VolumeX } from 'lucide-react';
import type { ChatMessage, User } from '../types';

interface ChatPanelProps {
  messages: ChatMessage[];
  onlineCount?: number;
  user: User | null;
  onSendMessage: (text: string) => Promise<void>;
  onDeleteMessage?: (msgId: string) => Promise<void>;
  onMuteUser?: (userId: string, userName: string) => Promise<void>;
  onOpenAuth: () => void;
}

export function ChatPanel({
  messages,
  onlineCount = 0,
  user,
  onSendMessage,
  onDeleteMessage,
  onMuteUser,
  onOpenAuth
}: ChatPanelProps) {
  const canModerate = user?.role === 'admin' || user?.role === 'moderator';
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      onOpenAuth();
      return;
    }
    const clean = text.trim();
    if (!clean) return;
    setError(null);
    setSending(true);
    try {
      await onSendMessage(clean);
      setText('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-[460px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-surface-1">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-bold text-white">Live Fan Chat</h3>
          {onlineCount > 0 && (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
              {onlineCount} online
            </span>
          )}
        </div>
        <span className="text-[11px] text-slate-400">AI moderated · 5 msgs / 10s</span>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-4 scrollbar-thin" aria-live="polite">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center text-xs text-slate-500">
            No messages yet. Start cheering for your team!
          </div>
        ) : (
          messages.map((m) => {
            const mine = m.userId === user?.id;
            return (
              <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                <div className="mb-0.5 flex items-center gap-1.5 text-[11px]">
                  <span className={`font-semibold ${mine ? 'text-emerald-300' : 'text-slate-300'}`}>
                    {m.userName}
                  </span>
                  {m.userRole === 'admin' && (
                    <span className="rounded bg-amber-500/20 px-1 py-0.2 text-[9px] font-bold uppercase text-amber-300">
                      Admin
                    </span>
                  )}
                  {m.userRole === 'moderator' && (
                    <span className="rounded bg-sky-500/20 px-1 py-0.2 text-[9px] font-bold uppercase text-sky-300">
                      Mod
                    </span>
                  )}
                  <span className="text-slate-500">
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  {canModerate && (
                    <span className="ml-1 inline-flex items-center gap-1">
                      {onDeleteMessage && (
                        <button
                          type="button"
                          title="Delete message"
                          aria-label="Delete message"
                          onClick={() => onDeleteMessage(m.id).catch(() => {})}
                          className="rounded p-0.5 text-slate-500 transition hover:bg-red-500/20 hover:text-red-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      )}
                      {onMuteUser && !mine && m.userRole !== 'admin' && (
                        <button
                          type="button"
                          title={`Mute ${m.userName} (5m)`}
                          aria-label={`Mute ${m.userName}`}
                          onClick={() => onMuteUser(m.userId, m.userName).catch(() => {})}
                          className="rounded p-0.5 text-slate-500 transition hover:bg-amber-500/20 hover:text-amber-300"
                        >
                          <VolumeX className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  )}
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                    mine
                      ? 'rounded-tr-sm bg-emerald-500/20 text-emerald-50 ring-1 ring-emerald-500/30'
                      : 'rounded-tl-sm bg-surface-2 text-slate-100 ring-1 ring-white/5'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {error && (
        <div
          role="alert"
          className="mx-3 mb-2 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-2 border-t border-white/10 p-3">
        <input
          type="text"
          value={text}
          maxLength={300}
          onChange={(e) => setText(e.target.value)}
          placeholder={user ? 'Send a message to the stadium...' : 'Guest Mode · Sign in to send chat messages'}
          aria-label="Chat message"
          className="flex-1 rounded-xl border border-white/10 bg-surface-0 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500/60"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Send chat message"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
