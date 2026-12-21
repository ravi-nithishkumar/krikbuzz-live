import { useState } from 'react';
import { Sparkles, Play, Zap, Shield, Users, TrendingUp, Share2, Check } from 'lucide-react';
import { formatBallBadge } from '../api';
import type { Ball, MatchInsights, Scorecard, User } from '../types';

const TEAM_COLORS: Record<string, string> = {
  IND: 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40',
  AUS: 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/40'
};

interface ScoreboardHeroProps {
  scorecard: Scorecard;
  insights: MatchInsights | null;
  onlineCount: number;
  latestCommentary: string | null;
  lastBall: Ball | null;
  user: User | null;
  simBusy: boolean;
  onSimulate: (payload: Record<string, unknown>) => void;
}

export function ScoreboardHero({
  scorecard,
  insights,
  onlineCount,
  latestCommentary,
  lastBall,
  user,
  simBusy,
  onSimulate
}: ScoreboardHeroProps) {
  const { match, score, activeInnings, recentBalls } = scorecard;
  const inn1 = scorecard.innings[0];
  const liveInsights = insights || scorecard.insights || null;
  const batProb = liveInsights?.winProbability?.[match.battingTeam] ?? 50;
  const bowlProb = liveInsights?.winProbability?.[match.bowlingTeam] ?? 50;
  const partnership = activeInnings.partnership;
  const currentBowlerStat = activeInnings.currentBowler
    ? activeInnings.bowlingCard.find((bw) => bw.name === activeInnings.currentBowler) || null
    : null;
  const chaseProgressPct =
    score.target && score.target > 0
      ? Math.min(100, Math.round((score.runs / score.target) * 100))
      : Math.min(100, Math.round((score.legalBalls / Math.max(1, match.totalOvers * 6)) * 100));
  const [copied, setCopied] = useState(false);

  async function handleShare() {
    const line = `${match.battingTeam} ${score.runs}/${score.wickets} (${score.overs} ov, CRR ${score.runRate.toFixed(2)})${
      liveInsights ? ` · Win Prob: ${match.battingTeam} ${batProb}% / ${match.bowlingTeam} ${bowlProb}% · Proj: ${liveInsights.projectedScore}` : ''
    } — Krikbuzz Live`;
    try {
      await navigator.clipboard.writeText(line);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  }

  const chaseText =
    match.status === 'completed' && match.result
      ? match.result
      : score.target !== null
        ? `${match.battingTeam} need ${score.runsNeeded} runs in ${score.ballsRemaining} balls (RRR ${score.requiredRunRate?.toFixed(2)})`
        : match.toss;

  return (
    <section
      aria-label="Live scoreboard"
      className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-surface-2 via-surface-1 to-surface-0 p-4 shadow-2xl sm:p-5"
    >
      <div className="pointer-events-none absolute -right-16 -top-16 h-48 w-48 rounded-full bg-emerald-500/10 blur-3xl" />

      {/* Top metadata row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-bold uppercase tracking-wider ${
              match.status === 'completed'
                ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-400/30'
                : 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-400/30'
            }`}
          >
            {match.status !== 'completed' && (
              <span className="h-1.5 w-1.5 animate-pulse-live rounded-full bg-emerald-400" />
            )}
            {match.status === 'completed' ? 'FINAL' : `LIVE · INN ${match.currentInnings}`}
          </span>
          <span className="font-medium text-slate-300">{match.format}</span>
          <span className="hidden text-slate-500 sm:inline">•</span>
          <span className="hidden truncate text-slate-400 sm:inline">{match.venue}</span>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
          {onlineCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-emerald-300">
              <Users className="h-3 w-3" /> {onlineCount} watching
            </span>
          )}
          <button
            type="button"
            onClick={handleShare}
            aria-label="Share live match insight"
            title="Copy live score & win probability"
            className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 font-sans text-[11px] text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Share2 className="h-3 w-3" />}
            <span>{copied ? 'Copied' : 'Share'}</span>
          </button>
          <span className="hidden text-slate-500 sm:inline">
            seq #{scorecard.lastSeq} · cycle {match.cycle}
          </span>
        </div>
      </div>

      {/* Main score display */}
      <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-300">
            <span
              className={`rounded-md px-2 py-0.5 font-mono text-xs font-bold ${
                TEAM_COLORS[match.battingTeam] || 'bg-white/10 text-white'
              }`}
            >
              {match.battingTeam}
            </span>
            <span className="text-slate-500">vs</span>
            <span
              className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                TEAM_COLORS[match.bowlingTeam] || 'bg-white/5 text-slate-300'
              }`}
            >
              {match.bowlingTeam}
            </span>
            {match.currentInnings === 2 && (
              <span className="ml-2 font-mono text-xs text-slate-400">
                ({inn1.battingTeam} {inn1.runs}/{inn1.wickets})
              </span>
            )}
          </div>

          <div className="mt-1.5 flex items-baseline gap-3">
            <span
              className="font-mono text-4xl font-extrabold tracking-tight text-white tabular-nums sm:text-5xl"
              aria-live="polite"
            >
              {score.runs}/{score.wickets}
            </span>
            <span className="font-mono text-lg font-semibold text-emerald-300 tabular-nums">
              ({score.overs} ov)
            </span>
          </div>

          <p className="mt-1 text-xs font-medium text-amber-300/90 sm:text-sm">{chaseText}</p>
          <div className="mt-2.5 w-full max-w-sm">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-3">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 via-orange-400 to-emerald-400 transition-all duration-500"
                style={{ width: `${chaseProgressPct}%` }}
              />
            </div>
            <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-400">
              <span>{score.target !== null ? `TARGET: ${score.target}` : `OVERS: ${score.overs}/${match.totalOvers}`}</span>
              <span>
                {score.requiredRunRate !== null
                  ? `REQ RR: ${score.requiredRunRate.toFixed(2)}`
                  : `${chaseProgressPct}%`}
              </span>
            </div>
          </div>
        </div>

        {/* Rates */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-3">
          <div className="rounded-xl border border-white/10 bg-surface-0/70 px-3 py-2 text-center">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              CRR
            </div>
            <div className="font-mono text-base font-bold text-white tabular-nums">
              {score.runRate.toFixed(2)}
            </div>
          </div>
          {score.target !== null ? (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-center">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                Target
              </div>
              <div className="font-mono text-base font-bold text-amber-200 tabular-nums">
                {score.target}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-white/10 bg-surface-0/70 px-3 py-2 text-center">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Overs
              </div>
              <div className="font-mono text-base font-bold text-white tabular-nums">
                {score.overs}/{match.totalOvers}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Current Batsmen & Current Bowler Cards (inspired by broadcast scoreboard) */}
      {(activeInnings.activeBatters.length > 0 || activeInnings.currentBowler) && (
        <div className="mt-4 grid gap-2.5 border-t border-white/5 pt-3.5 sm:grid-cols-2">
          {/* Current Batsmen */}
          <div className="rounded-xl border border-white/5 bg-surface-0/70 p-3">
            <div className="mb-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Current Batsmen</span>
              {partnership && partnership.balls > 0 && (
                <span className="font-mono text-emerald-300">
                  P&apos;ship {partnership.runs}({partnership.balls})
                </span>
              )}
            </div>
            <div className="space-y-2">
              {activeInnings.activeBatters.map((bat, i) => {
                const onStrike = i === activeInnings.activeBatters.length - 1;
                return (
                  <div key={bat.name} className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className={`truncate text-xs font-semibold ${onStrike ? 'text-white' : 'text-slate-300'}`}>
                        {bat.name}
                        {onStrike && <span className="ml-1 text-amber-400">•</span>}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500">
                        SR: {bat.strikeRate.toFixed(1)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-sm font-bold text-white tabular-nums">
                        {bat.runs}
                      </div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {bat.balls}B · {bat.fours}×4 · {bat.sixes}×6
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Current Bowler */}
          <div className="rounded-xl border border-white/5 bg-surface-0/70 p-3">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Current Bowler
            </div>
            {currentBowlerStat ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">
                      {currentBowlerStat.name}
                    </div>
                    <div className="font-mono text-[10px] text-slate-500">
                      Econ: {currentBowlerStat.economy.toFixed(2)} · {currentBowlerStat.dots} dots
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-mono text-sm font-bold text-amber-300 tabular-nums">
                      {currentBowlerStat.wickets}/{currentBowlerStat.runs}
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">
                      {currentBowlerStat.overs} overs
                    </div>
                  </div>
                </div>
                {activeInnings.currentOverBalls.length > 0 && (
                  <div className="mt-2.5 flex items-center gap-1.5 border-t border-white/5 pt-2">
                    <span className="font-mono text-[10px] text-slate-500">
                      OV {activeInnings.currentOver}:
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {activeInnings.currentOverBalls.map((b) => {
                        const badge = formatBallBadge(b);
                        return (
                          <span
                            key={b.seq}
                            className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-mono text-[10px] tabular-nums ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="text-xs text-slate-500">Waiting for bowler...</div>
            )}
          </div>
        </div>
      )}

      {/* Win Probability bar */}
      {liveInsights && (
        <div className="mt-3 rounded-xl border border-white/5 bg-surface-0/60 px-3 py-2">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="inline-flex items-center gap-1 font-semibold text-sky-300">
              <TrendingUp className="h-3 w-3" /> {match.battingTeam} {batProb}%
            </span>
            <span className="font-mono text-[10px] text-slate-400">
              Proj: <strong className="text-slate-200">{liveInsights.projectedScore}</strong>
            </span>
            <span className="font-semibold text-amber-300">
              {bowlProb}% {match.bowlingTeam}
            </span>
          </div>
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-3">
            <div
              className="bg-gradient-to-r from-sky-500 to-emerald-400 transition-all duration-500"
              style={{ width: `${batProb}%` }}
            />
            <div
              className="bg-gradient-to-r from-amber-500 to-amber-400 transition-all duration-500"
              style={{ width: `${bowlProb}%` }}
            />
          </div>
        </div>
      )}

      {/* Recent balls strip */}
      <div className="mt-3 flex items-center gap-2 overflow-x-auto pb-1 scrollbar-thin">
        <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          Recent
        </span>
        <div className="flex items-center gap-1.5">
          {recentBalls.length === 0 ? (
            <span className="text-xs text-slate-500">Waiting for first delivery...</span>
          ) : (
            recentBalls.slice(0, 12).map((ball) => {
              const badge = formatBallBadge(ball);
              return (
                <span
                  key={ball.seq}
                  title={`Seq #${ball.seq} · ${ball.bowler} to ${ball.batter}`}
                  className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-xs tabular-nums ${
                    ball.seq === lastBall?.seq ? 'animate-ball-pop' : ''
                  } ${badge.cls}`}
                >
                  {badge.label}
                </span>
              );
            })
          )}
        </div>
      </div>

      {/* Latest AI Commentary ticker */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2 text-xs">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
        <p className="leading-relaxed text-slate-200">
          {latestCommentary || 'AI commentary will appear right after each delivery — never blocking the live score.'}
        </p>
      </div>

      {/* Admin quick controls */}
      {user?.role === 'admin' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
            <Shield className="h-3.5 w-3.5" /> Admin
          </span>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onSimulate({ count: 1 })}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30 transition hover:bg-emerald-500/30 disabled:opacity-50"
          >
            <Play className="h-3 w-3" /> Next ball
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onSimulate({ runs: 6 })}
            className="rounded-lg bg-white/5 px-2.5 py-1 text-xs font-semibold text-slate-200 ring-1 ring-white/10 transition hover:bg-white/10 disabled:opacity-50"
          >
            + Six
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onSimulate({ isWicket: true, wicketType: 'bowled' })}
            className="rounded-lg bg-red-500/15 px-2.5 py-1 text-xs font-semibold text-red-300 ring-1 ring-red-500/30 transition hover:bg-red-500/25 disabled:opacity-50"
          >
            + Wicket
          </button>
          <button
            type="button"
            disabled={simBusy}
            onClick={() => onSimulate({ count: 6 })}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-400/30 transition hover:bg-amber-500/25 disabled:opacity-50"
          >
            <Zap className="h-3 w-3" /> Full over
          </button>
        </div>
      )}
    </section>
  );
}
