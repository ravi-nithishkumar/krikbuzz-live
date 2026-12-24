import { TEAM_ROSTERS, computeScorecard, computeMatchInsights } from './cricket.js';
import { generateBallCommentary, generateInningsSummary } from './ai.js';

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught & bowled', 'stumped', 'run out'];

function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function sampleOutcome(override) {
  if (override && typeof override === 'object') {
    if (override.isWicket) {
      return {
        isLegal: true,
        extraType: null,
        runsBat: 0,
        runsExtra: 0,
        totalRuns: 0,
        isWicket: true,
        wicketType: override.wicketType || 'caught'
      };
    }
    if (override.extraType === 'wide') {
      const extra = Math.max(1, Number(override.runs ?? 1));
      return { isLegal: false, extraType: 'wide', runsBat: 0, runsExtra: extra, totalRuns: extra, isWicket: false, wicketType: null };
    }
    if (override.extraType === 'noball') {
      const bat = Math.max(0, Number(override.runsBat ?? 0));
      return { isLegal: false, extraType: 'noball', runsBat: bat, runsExtra: 1, totalRuns: bat + 1, isWicket: false, wicketType: null };
    }
    if (typeof override.runs === 'number') {
      const r = Math.max(0, Math.min(6, override.runs));
      return { isLegal: true, extraType: null, runsBat: r, runsExtra: 0, totalRuns: r, isWicket: false, wicketType: null };
    }
  }

  const roll = Math.random();
  if (roll < 0.24) return { isLegal: true, extraType: null, runsBat: 0, runsExtra: 0, totalRuns: 0, isWicket: false, wicketType: null };
  if (roll < 0.50) return { isLegal: true, extraType: null, runsBat: 1, runsExtra: 0, totalRuns: 1, isWicket: false, wicketType: null };
  if (roll < 0.64) return { isLegal: true, extraType: null, runsBat: 2, runsExtra: 0, totalRuns: 2, isWicket: false, wicketType: null };
  if (roll < 0.66) return { isLegal: true, extraType: null, runsBat: 3, runsExtra: 0, totalRuns: 3, isWicket: false, wicketType: null };
  if (roll < 0.80) return { isLegal: true, extraType: null, runsBat: 4, runsExtra: 0, totalRuns: 4, isWicket: false, wicketType: null };
  if (roll < 0.88) return { isLegal: true, extraType: null, runsBat: 6, runsExtra: 0, totalRuns: 6, isWicket: false, wicketType: null };
  if (roll < 0.925) return { isLegal: true, extraType: null, runsBat: 0, runsExtra: 0, totalRuns: 0, isWicket: true, wicketType: pickRandom(WICKET_TYPES) };
  if (roll < 0.96) return { isLegal: false, extraType: 'wide', runsBat: 0, runsExtra: 1, totalRuns: 1, isWicket: false, wicketType: null };
  if (roll < 0.98) return { isLegal: false, extraType: 'noball', runsBat: 0, runsExtra: 1, totalRuns: 1, isWicket: false, wicketType: null };
  return { isLegal: true, extraType: 'legbye', runsBat: 0, runsExtra: 1, totalRuns: 1, isWicket: false, wicketType: null };
}

function deriveCreaseState(inningsBalls, batRoster, bowlRoster, overNum) {
  const dismissed = new Set();
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextIdx = 2;

  for (const b of inningsBalls) {
    if (b.isWicket) {
      dismissed.add(b.dismissedBatter || b.batter);
      if (nextIdx < batRoster.length) {
        strikerIdx = nextIdx;
        nextIdx += 1;
      }
    }
    const rotateRuns = b.extraType === 'wide' ? b.runsExtra - 1 : b.totalRuns;
    if (rotateRuns % 2 === 1) {
      const tmp = strikerIdx;
      strikerIdx = nonStrikerIdx;
      nonStrikerIdx = tmp;
    }
    // End of over swap
    if (b.isLegal && b.ballInOver === 6) {
      const tmp = strikerIdx;
      strikerIdx = nonStrikerIdx;
      nonStrikerIdx = tmp;
    }
  }

  const batter = batRoster[Math.min(strikerIdx, batRoster.length - 1)];
  const bowler = bowlRoster[(overNum - 1) % bowlRoster.length];
  return { batter, bowler };
}

export function createMatchSimulator({ db, hub, intervalMs = 2500 }) {
  let demoTimer = null;
  let pauseTicks = 0;

  async function finalizeInningsSummary(match, inningsData, cycleAtCall) {
    const summary = await generateInningsSummary(inningsData, match);
    const latestMatch = db.getMatch(match.id);
    if (!latestMatch || latestMatch.cycle !== cycleAtCall) return null;
    const saved = db.saveInningsSummary({ matchId: match.id, ...summary });
    hub.broadcast(match.id, {
      type: 'innings_summary',
      matchId: match.id,
      cycle: cycleAtCall,
      summary: saved
    });
    return saved;
  }

  function stepMatch(matchId = 'demo', override = null) {
    let match = db.getMatch(matchId);
    if (!match) throw new Error(`Match "${matchId}" not found.`);

    // Handle match completed -> restart cycle for always-live demo BEFORE reading balls/summaries
    if (match.status === 'completed') {
      const nextCycle = (match.cycle || 1) + 1;
      const battingFirst = nextCycle % 2 === 1 ? match.team_a_short : match.team_b_short;
      const firstTeamName = battingFirst === match.team_a_short ? match.team_a : match.team_b;
      const tossText = `${firstTeamName} won the toss and elected to bat first`;
      db.resetDemoMatchForNewCycle(matchId, nextCycle, tossText, battingFirst);
      match = db.getMatch(matchId);
      hub.broadcast(matchId, {
        type: 'match_reset',
        matchId,
        cycle: nextCycle,
        toss: tossText,
        battingFirst
      });
    }

    const cycleAtStart = match.cycle || 1;
    const existingBalls = db.getAllBalls(matchId);
    const summaries = db.getInningsSummaries(matchId);

    const scorecardBefore = computeScorecard(match, existingBalls, summaries);
    const active = scorecardBefore.activeInnings;
    const batRoster = TEAM_ROSTERS[active.battingTeam]?.batters || TEAM_ROSTERS.IND.batters;
    const bowlRoster = TEAM_ROSTERS[active.bowlingTeam]?.bowlers || TEAM_ROSTERS.AUS.bowlers;

    const inningsBalls = existingBalls.filter((b) => b.innings === match.current_innings);
    const legalBefore = active.legalBalls;
    const overNum = Math.floor(legalBefore / 6) + 1;
    const outcome = sampleOutcome(override);
    const ballInOver = outcome.isLegal ? (legalBefore % 6) + 1 : Math.min(6, (legalBefore % 6) + 1);

    const { batter, bowler } = deriveCreaseState(inningsBalls, batRoster, bowlRoster, overNum);

    const inserted = db.insertBall({
      matchId,
      innings: match.current_innings,
      overNum,
      ballInOver,
      isLegal: outcome.isLegal,
      extraType: outcome.extraType,
      runsBat: outcome.runsBat,
      runsExtra: outcome.runsExtra,
      totalRuns: outcome.totalRuns,
      isWicket: outcome.isWicket,
      wicketType: outcome.wicketType,
      dismissedBatter: outcome.isWicket ? batter : null,
      batter,
      bowler
    });

    // Compute updated state after this ball
    const updatedBalls = [...existingBalls, inserted];
    const scorecardAfter = computeScorecard(match, updatedBalls, summaries);
    const afterInnings = scorecardAfter.activeInnings;

    // 1) IMMEDIATELY broadcast the ball to all WebSocket clients (never blocked by AI)
    const liveInsights = computeMatchInsights(scorecardAfter);
    hub.broadcast(matchId, {
      type: 'ball',
      ...inserted,
      score: scorecardAfter.score
    });
    hub.broadcast(matchId, {
      type: 'insights',
      matchId,
      insights: liveInsights
    });

    // 2) Fire-and-forget async AI commentary (grounded strictly from ball data)
    generateBallCommentary(inserted, {
      scoreText: `${afterInnings.battingTeam} ${afterInnings.runs}/${afterInnings.wickets}`
    })
      .then((res) => {
        if (!res?.text) return;
        const latestMatch = db.getMatch(matchId);
        if (!latestMatch || latestMatch.cycle !== cycleAtStart) return;
        db.updateBallCommentary(matchId, inserted.seq, res.text, res.source);
        hub.broadcast(matchId, {
          type: 'ball_commentary',
          matchId,
          cycle: cycleAtStart,
          seq: inserted.seq,
          commentary: res.text,
          commentarySource: res.source
        });
      })
      .catch(() => {
        // Never disrupt live feed
      });

    // 3) Check if over just completed -> score predictions for this over & push leaderboard
    const legalAfter = afterInnings.legalBalls;
    const overCompleted = outcome.isLegal && legalAfter > 0 && legalAfter % 6 === 0;
    let scoredPredictions = [];
    if (overCompleted) {
      const overTotalRuns = afterInnings.overRuns[overNum] || 0;
      scoredPredictions = db.scorePredictionsForOver(matchId, match.current_innings, overNum, overTotalRuns);
      if (scoredPredictions.length > 0) {
        hub.broadcast(matchId, {
          type: 'prediction_scored',
          matchId,
          innings: match.current_innings,
          over: overNum,
          actualRuns: overTotalRuns,
          scored: scoredPredictions
        });
        hub.broadcast(matchId, {
          type: 'leaderboard',
          matchId,
          leaderboard: db.getLeaderboard(matchId)
        });
      }
    }

    // 4) Check innings end / match end
    const maxLegalBalls = match.total_overs * 6;
    const allOut = afterInnings.wickets >= 10;
    const oversDone = legalAfter >= maxLegalBalls;
    const targetReached =
      match.current_innings === 2 && scorecardAfter.score.target !== null && afterInnings.runs >= scorecardAfter.score.target;

    if (match.current_innings === 1 && (allOut || oversDone)) {
      // Score any remaining pending predictions if innings ended early via all-out
      if (!overCompleted) {
        const overTotalRuns = afterInnings.overRuns[overNum] || 0;
        const extraScored = db.scorePredictionsForOver(matchId, 1, overNum, overTotalRuns);
        if (extraScored.length) {
          scoredPredictions.push(...extraScored);
          hub.broadcast(matchId, {
            type: 'leaderboard',
            matchId,
            leaderboard: db.getLeaderboard(matchId)
          });
        }
      }
      db.updateMatch(matchId, { current_innings: 2 });
      finalizeInningsSummary(match, afterInnings, cycleAtStart).catch(() => {});
      hub.broadcast(matchId, {
        type: 'innings_break',
        matchId,
        target: afterInnings.runs + 1,
        firstInningsTeam: afterInnings.battingTeam
      });
      pauseTicks = 2;
    } else if (match.current_innings === 2 && (targetReached || allOut || oversDone)) {
      if (!overCompleted) {
        const overTotalRuns = afterInnings.overRuns[overNum] || 0;
        const extraScored = db.scorePredictionsForOver(matchId, 2, overNum, overTotalRuns);
        if (extraScored.length) {
          scoredPredictions.push(...extraScored);
          hub.broadcast(matchId, {
            type: 'leaderboard',
            matchId,
            leaderboard: db.getLeaderboard(matchId)
          });
        }
      }
      const inn1 = scorecardAfter.innings[0];
      const inn2 = scorecardAfter.innings[1];
      let result = 'Match tied';
      if (inn2.runs > inn1.runs) {
        result = `${inn2.battingTeam} won by ${10 - inn2.wickets} wicket${10 - inn2.wickets === 1 ? '' : 's'}`;
      } else if (inn1.runs > inn2.runs) {
        result = `${inn1.battingTeam} won by ${inn1.runs - inn2.runs} run${inn1.runs - inn2.runs === 1 ? '' : 's'}`;
      }
      db.updateMatch(matchId, { status: 'completed', result });
      finalizeInningsSummary(match, afterInnings, cycleAtStart).catch(() => {});
      hub.broadcast(matchId, {
        type: 'match_completed',
        matchId,
        result
      });
      pauseTicks = 4; // Show final result briefly before looping
    }

    return {
      ball: inserted,
      scorecard: computeScorecard(db.getMatch(matchId), db.getAllBalls(matchId), db.getInningsSummaries(matchId)),
      overCompleted,
      scoredPredictions
    };
  }

  function startDemoLoop() {
    if (demoTimer) return;
    // Seed a couple initial balls if brand new DB so first load feels immediately alive
    if (db.getLastSeq('demo') === 0) {
      stepMatch('demo', { runs: 4 });
      stepMatch('demo', { runs: 1 });
      stepMatch('demo', { runs: 6 });
    }
    demoTimer = setInterval(() => {
      try {
        if (pauseTicks > 0) {
          pauseTicks -= 1;
          return;
        }
        stepMatch('demo');
      } catch (err) {
        console.error('[simulator] error:', err.message);
      }
    }, intervalMs);
    demoTimer.unref?.();
  }

  function stopDemoLoop() {
    if (demoTimer) {
      clearInterval(demoTimer);
      demoTimer = null;
    }
  }

  return { stepMatch, startDemoLoop, stopDemoLoop };
}
