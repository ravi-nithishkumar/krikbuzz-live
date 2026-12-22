import { User as UserIcon, Shield, Trophy, Target, Award, LogOut } from 'lucide-react';
import type { LeaderboardEntry, Prediction, User } from '../types';

interface ProfilePanelProps {
  user: User | null;
  predictions: Prediction[];
  leaderboard: LeaderboardEntry[];
  onOpenAuth: () => void;
  onLogout: () => void;
}

export function ProfilePanel({
  user,
  predictions,
  leaderboard,
  onOpenAuth,
  onLogout
}: ProfilePanelProps) {
  if (!user) {
    return (
      <div className="rounded-2xl border border-white/10 bg-surface-1 p-8 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-300">
          <UserIcon className="h-6 w-6" />
        </div>
        <span className="mb-2 inline-flex items-center rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
          Guest Mode
        </span>
        <h3 className="text-base font-bold text-white">Browsing as Guest</h3>
        <p className="mx-auto mt-1 max-w-sm text-xs text-slate-400">
          You have full access to live scores, commentary, scorecard, AI insights, and the public leaderboard. Sign in to submit predictions, send chat messages, and track your rank.
        </p>
        <button
          type="button"
          onClick={onOpenAuth}
          className="mt-4 rounded-xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
        >
          Sign in / Sign up
        </button>
      </div>
    );
  }

  const lbEntry = leaderboard.find((e) => e.userId === user.id);
  const rank = lbEntry ? leaderboard.findIndex((e) => e.userId === user.id) + 1 : null;
  const scored = predictions.filter((p) => p.status === 'scored');
  const exact = scored.filter((p) => p.points === 10).length;
  const accuracy = scored.length > 0 ? Math.round((exact / scored.length) * 100) : 0;
  const totalPts = lbEntry?.points ?? scored.reduce((s, p) => s + (p.points || 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-surface-1 p-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-sky-500 text-xl font-extrabold text-slate-950">
            {user.name.slice(0, 2).toUpperCase()}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-white">{user.name}</h3>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  user.role === 'admin'
                    ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/30'
                    : 'bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {user.role === 'admin' && <Shield className="h-3 w-3" />}
                {user.role}
              </span>
            </div>
            <p className="text-xs text-slate-400">{user.email}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-surface-0 px-3.5 py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/10 hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" /> Sign out
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
            <Trophy className="h-3.5 w-3.5 text-amber-400" /> Rank
          </div>
          <div className="mt-1 font-mono text-2xl font-extrabold text-white">
            {rank ? `#${rank}` : '—'}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
            <Award className="h-3.5 w-3.5 text-emerald-400" /> Points
          </div>
          <div className="mt-1 font-mono text-2xl font-extrabold text-emerald-300">{totalPts}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
            <Target className="h-3.5 w-3.5 text-sky-400" /> Exact Hits
          </div>
          <div className="mt-1 font-mono text-2xl font-extrabold text-white">{exact}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400">
            Accuracy
          </div>
          <div className="mt-1 font-mono text-2xl font-extrabold text-amber-300">{accuracy}%</div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
        <h4 className="mb-2.5 text-sm font-bold text-white">Recent Predictions</h4>
        {predictions.length === 0 ? (
          <p className="text-xs text-slate-500">
            You haven&apos;t locked any predictions in this match yet. Head to the Predict tab!
          </p>
        ) : (
          <div className="space-y-2">
            {predictions.slice(0, 12).map((p) => (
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
                      (actual: {p.actualRuns} · {p.actualBucket})
                    </span>
                  )}
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-bold ${
                    p.status === 'pending'
                      ? 'bg-amber-500/15 text-amber-300'
                      : p.points === 10
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : p.points === 3
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {p.status === 'pending' ? 'Pending' : `+${p.points}`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
