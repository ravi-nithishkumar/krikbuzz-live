import { useState } from 'react';
import { WifiOff } from 'lucide-react';
import type { Scorecard } from '../types';

interface ScorecardPanelProps {
  scorecard: Scorecard;
  offlineCachedAt: number | null;
}

export function ScorecardPanel({ scorecard, offlineCachedAt }: ScorecardPanelProps) {
  const [selectedInnings, setSelectedInnings] = useState<number>(scorecard.match.currentInnings);
  const inn = scorecard.innings[selectedInnings - 1] || scorecard.activeInnings;

  return (
    <div className="space-y-4">
      {offlineCachedAt && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <WifiOff className="h-4 w-4 shrink-0" />
          <span>
            Showing offline cached scorecard saved at{' '}
            {new Date(offlineCachedAt).toLocaleTimeString()}.
          </span>
        </div>
      )}

      <div className="flex items-center gap-2">
        {scorecard.innings.map((item) => (
          <button
            key={item.innings}
            type="button"
            onClick={() => setSelectedInnings(item.innings)}
            className={`rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              selectedInnings === item.innings
                ? 'bg-emerald-500 text-slate-950'
                : 'border border-white/10 bg-surface-1 text-slate-300 hover:bg-surface-2'
            }`}
          >
            {item.battingTeam} {item.runs}/{item.wickets}{' '}
            <span className="font-mono opacity-80">({item.overs})</span>
          </button>
        ))}
      </div>

      {/* Batting Table */}
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-surface-1">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <h3 className="text-sm font-bold text-white">Batting · {inn.battingTeam}</h3>
          <span className="font-mono text-xs text-slate-400">
            Extras: {inn.extras.total} (wd {inn.extras.wides}, nb {inn.extras.noballs}, b {inn.extras.byes}, lb {inn.extras.legbyes})
          </span>
        </div>

        {inn.battingCard.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Innings hasn&apos;t started yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/5 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Batter</th>
                  <th className="px-2 py-2.5 text-right font-medium">R</th>
                  <th className="px-2 py-2.5 text-right font-medium">B</th>
                  <th className="px-2 py-2.5 text-right font-medium">4s</th>
                  <th className="px-2 py-2.5 text-right font-medium">6s</th>
                  <th className="px-4 py-2.5 text-right font-medium">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {inn.battingCard.map((b) => (
                  <tr key={b.name} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-white">{b.name}</div>
                      <div className="text-[11px] text-slate-400">{b.dismissal}</div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-white tabular-nums">
                      {b.runs}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                      {b.balls}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                      {b.fours}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                      {b.sixes}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-emerald-300 tabular-nums">
                      {b.strikeRate.toFixed(1)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bowling Table */}
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-surface-1">
        <div className="border-b border-white/10 px-4 py-3">
          <h3 className="text-sm font-bold text-white">Bowling · {inn.bowlingTeam}</h3>
        </div>
        {inn.bowlingCard.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">No overs bowled yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/5 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Bowler</th>
                  <th className="px-2 py-2.5 text-right font-medium">O</th>
                  <th className="px-2 py-2.5 text-right font-medium">R</th>
                  <th className="px-2 py-2.5 text-right font-medium">W</th>
                  <th className="px-2 py-2.5 text-right font-medium">Dots</th>
                  <th className="px-4 py-2.5 text-right font-medium">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {inn.bowlingCard.map((bw) => (
                  <tr key={bw.name} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-semibold text-white">{bw.name}</td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                      {bw.overs}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-300 tabular-nums">
                      {bw.runs}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold text-amber-300 tabular-nums">
                      {bw.wickets}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono text-slate-400 tabular-nums">
                      {bw.dots}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-emerald-300 tabular-nums">
                      {bw.economy.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Fall of Wickets */}
      {inn.fallOfWickets.length > 0 && (
        <div className="rounded-2xl border border-white/10 bg-surface-1 p-4">
          <h3 className="mb-2 text-sm font-bold text-white">Fall of Wickets</h3>
          <div className="flex flex-wrap gap-2">
            {inn.fallOfWickets.map((fw) => (
              <span
                key={fw.seq}
                className="rounded-lg border border-red-500/20 bg-red-500/10 px-2.5 py-1 text-xs text-red-200"
              >
                <span className="font-mono font-bold">
                  {fw.wicket}-{fw.runs}
                </span>{' '}
                {fw.batter} <span className="font-mono text-red-300/80">({fw.overs})</span>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
