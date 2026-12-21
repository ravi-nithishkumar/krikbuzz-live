import React, { useState } from 'react';
import { Sparkles, Send, Mic, MicOff, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import type { AskResponse } from '../types';

interface QaItem {
  id: number;
  question: string;
  response: AskResponse;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current run rate?',
  'What happened on the last ball?',
  'Show fall of wickets',
  'What is the weather forecast?'
];

interface AskMatchPanelProps {
  matchId: string;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [items, setItems] = useState<QaItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function ask(qText: string) {
    const clean = qText.trim();
    if (!clean) return;
    setError(null);
    setLoading(true);
    try {
      const response = await api.askMatch(matchId, clean);
      setItems((prev) => [{ id: Date.now(), question: clean, response }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to ask the match right now.');
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    ask(question);
  }

  // Bonus: Voice "Ask the match" via Web Speech API
  function toggleVoice() {
    const SpeechRec =
      (window as unknown as Record<string, new () => { lang: string; interimResults: boolean; onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void }>).SpeechRecognition ||
      (window as unknown as Record<string, new () => { lang: string; interimResults: boolean; onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void; onend: () => void; onerror: () => void; start: () => void }>).webkitSpeechRecognition;

    if (!SpeechRec) {
      setError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    setListening(true);
    setError(null);

    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript || '';
      if (transcript) {
        setQuestion(transcript);
        ask(transcript);
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-emerald-500/15 p-2 text-emerald-300">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Ask the Match (Grounded AI)</h3>
              <p className="text-[11px] text-slate-400">
                Answers strictly from recorded ball-by-ball DB data. Refuses unknown stats.
              </p>
            </div>
          </div>
          <span className="hidden items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 sm:inline-flex">
            <ShieldCheck className="h-3 w-3" /> Verified numbers
          </span>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask e.g. Who is the top scorer?"
            aria-label="Ask the match a question"
            className="flex-1 rounded-xl border border-white/10 bg-surface-0 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-500/60"
          />
          <button
            type="button"
            onClick={toggleVoice}
            title="Voice Ask (Web Speech API)"
            aria-label="Ask using voice"
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition ${
              listening
                ? 'animate-pulse border-red-400 bg-red-500/20 text-red-300'
                : 'border-white/10 bg-surface-0 text-slate-300 hover:border-emerald-400/50 hover:text-emerald-300'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" /> Ask
          </button>
        </form>

        <div className="mt-3 flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              disabled={loading}
              onClick={() => ask(s)}
              className="rounded-full border border-white/10 bg-surface-0 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-emerald-400/50 hover:text-emerald-200 disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
          >
            {error}
          </div>
        )}
      </div>

      {/* Answers list */}
      <div className="space-y-3" aria-live="polite">
        {loading && (
          <div className="rounded-2xl border border-white/10 bg-surface-1 p-4 text-xs text-slate-400">
            Checking stored ball-by-ball stats...
          </div>
        )}

        {items.length === 0 && !loading && (
          <div className="rounded-2xl border border-dashed border-white/10 bg-surface-1/50 p-6 text-center text-xs text-slate-500">
            Tap a suggestion above, type a question, or press the mic icon to ask about this match.
          </div>
        )}

        {items.map((item) => (
          <div key={item.id} className="rounded-2xl border border-white/10 bg-surface-1 p-4">
            <p className="text-xs font-semibold text-slate-300">Q: {item.question}</p>
            <p className="mt-2 text-sm leading-relaxed text-white">{item.response.answer}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[10px]">
              <span
                className={`rounded-full px-2 py-0.5 font-semibold ${
                  item.response.refused
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {item.response.refused ? 'Scope Guard (Refused)' : 'Grounded in DB'}
              </span>
              {item.response.source && (
                <span className="rounded-full bg-surface-0 px-2 py-0.5 font-mono text-slate-400">
                  {item.response.source}
                </span>
              )}
              {item.response.citations?.map((c) => (
                <span key={c} className="rounded-full bg-white/5 px-2 py-0.5 font-mono text-slate-400">
                  {c}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
