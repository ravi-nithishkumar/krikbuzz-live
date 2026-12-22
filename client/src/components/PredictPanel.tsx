import { useState } from 'react';
import { Target, Trophy, Lock, CheckCircle2, Clock } from 'lucide-react';
import type { LeaderboardEntry, Prediction, Scorecard, User } from '../types';

interface PredictPanelProps {
  scorecard: Scorecard;
  user: User | null;
  predictions: Prediction[];
  leaderboard: LeaderboardEntry[];
  onSubmitPrediction: (innings: number, over: number, bucket: '0-5' | '6-10' | '11+') => Promise<void>;
  onOpenAuth: () => void;
}

const BUCKETS: Array<{ value: '0-5' | '6-10' | '11+'; title: string; subtitle: string }> = [
  { value: '0-5', title: '0–5 runs', subtitle: 'Tight over / wicket' },
  { value: '6-10', title: '6–10 runs', subtitle: 'Balanced over' },
  { value: '11+', title: '11+ runs', subtitle: 'Big hitting over' }
];

export function PredictPanel({
  scorecard,
  user,
  predictions,
  leaderboard,
  onSubmitPrediction,
  onOpenAuth
}: PredictPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const nextOver = scorecard.nextPredictableOver;
  const currentInnings = scorecard.match.currentInnings;
  const existingForNext = nextOver
    ? predictions.find((p) => p.innings === currentInnings && p.over === nextOver)
    : undefined;

  async function handlePick(bucket: '0-5' | '6-10' | '11+') {
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!nextOver) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      await onSubmitPrediction(currentInnings, nextOver, bucket);
      setFeedback({ type: 'ok', text: `Locked in "${bucket}" for Innings ${currentInnings}, Over ${nextOver}!` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Could not save prediction.' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Predictor card */}
      <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-amber-500/15 p-2 text-amber-300">
              <Target className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Predict the Next Over</h3>
              <p className="text-[11px] text-slate-400">
                Exact bucket: <span className="font-semibold text-emerald-300">+10 pts</span> · Adjacent bucket:{' '}
                <span className="font-semibold text-amber-300">+3 pts</span>
              </p>
            </div>
          </div>

          {nextOver ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
              <Clock className="h-3 w-3" /> INN {currentInnings} · OV {nextOver}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-400">
              <Lock className="h-3 w-3" /> Final over in progress
            </span>
          )}
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-3 rounded-xl px-3 py-2 text-xs ${
              feedback.type === 'ok'
                ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border border-red-500/30 bg-red-500/10 text-red-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {!user ? (
          <div className="mt-4 rounded-xl border border-dashed border-white/15 bg-surface-0/60 p-4 text-center">
            <p className="text-xs text-slate-300">
              You&apos;re in <span className="font-semibold text-sky-300">Guest Mode</span>. Sign in to lock your prediction for Over {nextOver ?? '—'}.
            </p>
            <button
              type="button"
              onClick={onOpenAuth}
              className="mt-2.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
            >
              Sign in / Sign up
            </button>
          </div>
        ) : !nextOver ? (
          <p className="mt-3 text-xs text-slate-400">
            All overs in this innings have started. Next innings predictions will open automatically!
          </p>
        ) : existingForNext ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Prediction locked: <strong className="font-mono">{existingForNext.bucket}</strong> runs in Innings{' '}
              {existingForNext.innings}, Over {existingForNext.over}. Scoring runs automatically when the over ends.
            </span>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-3 gap-2">
            {BUCKETS.map((b) => (
              <button
                key={b.value}
                type="button"
                disabled={submitting}
                onClick={() => handlePick(b.value)}
                className="flex flex-col items-center rounded-xl border border-white/10 bg-surface-0 px-2 py-3 text-center transition hover:border-emerald-400/60 hover:bg-emerald-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-400 disabled:opacity-50"
              >
                <span className="font-mono text-sm font-bold text-white">{b.title}</span>
                <span className="mt-0.5 text-[10px] text-slate-400">{b.subtitle}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Live Leaderboard */}
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-surface-1">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">Live Leaderboard</h3>
          </div>
          <span className="text-[11px] text-slate-400">Updates after every over</span>
        </div>

        {leaderboard.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No predictions scored yet. Be the first on the board!
          </div>
        ) : (
          <ul className="divide-y divide-white/5">
            {leaderboard.map((entry, idx) => (
              <li
                key={entry.userId}
                className={`flex items-center justify-between px-4 py-3 text-xs ${
                  entry.userId === user?.id ? 'bg-emerald-500/10' : ''
                }`}
              >
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-6 w-6 items-center justify-center rounded-full font-mono text-[11px] font-bold ${
                      idx === 0
                        ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
                        : idx === 1
                          ? 'bg-slate-400/20 text-slate-200'
                          : idx === 2
                            ? 'bg-orange-500/20 text-orange-300'
                            : 'bg-surface-0 text-slate-400'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div>
                    <div className="font-semibold text-white">
                      {entry.name}{' '}
                      {entry.userId === user?.id && (
                        <span className="ml-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300">
                          You
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {entry.exactHits} exact · {entry.closeHits} close · {entry.totalPredictions} picks
                      {typeof entry.accuracyPct === 'number' ? ` · ${entry.accuracyPct}% acc` : ''}
                    </div>
                  </div>
                </div>
                <span className="font-mono text-base font-extrabold text-emerald-300 tabular-nums">
                  {entry.points} <span className="text-[10px] font-medium text-slate-400">pts</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* My Predictions History */}
      {user && predictions.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
          <h3 className="mb-2.5 text-sm font-bold text-white">My Predictions</h3>
          <div className="space-y-2">
            {predictions.slice(0, 10).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-white/5 bg-surface-0/70 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-200">
                    INN {p.innings} · OV {p.over}
                  </span>
                  <span className="mx-2 text-slate-600">→</span>
                  <span className="font-mono font-bold text-white">{p.bucket}</span>
                  {p.status === 'scored' && (
                    <span className="ml-2 text-slate-400">
                      (actual: {p.actualRuns} runs · {p.actualBucket})
                    </span>
                  )}
                </div>
                {p.status === 'pending' ? (
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    Pending
                  </span>
                ) : (
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                      p.points === 10
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : p.points === 3
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    +{p.points}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
