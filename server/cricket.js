export const VALID_BUCKETS = ['0-5', '6-10', '11+'];

export const TEAM_ROSTERS = {
  IND: {
    name: 'India',
    short: 'IND',
    batters: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'Rishabh Pant',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Kuldeep Yadav',
      'Jasprit Bumrah',
      'Arshdeep Singh'
    ],
    bowlers: [
      'Jasprit Bumrah',
      'Arshdeep Singh',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Kuldeep Yadav',
      'Axar Patel'
    ]
  },
  AUS: {
    name: 'Australia',
    short: 'AUS',
    batters: [
      'Travis Head',
      'David Warner',
      'Mitchell Marsh',
      'Glenn Maxwell',
      'Steven Smith',
      'Marcus Stoinis',
      'Tim David',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood'
    ],
    bowlers: [
      'Mitchell Starc',
      'Josh Hazlewood',
      'Pat Cummins',
      'Marcus Stoinis',
      'Adam Zampa',
      'Glenn Maxwell'
    ]
  }
};

export function computeOversString(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  const completed = Math.floor(safe / 6);
  const balls = safe % 6;
  return `${completed}.${balls}`;
}

export function computeRunRate(totalRuns, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((totalRuns / legalBalls) * 6).toFixed(2));
}

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  if (predictedBucket === actualBucket) return { points: 10, actualBucket };
  const pIdx = VALID_BUCKETS.indexOf(predictedBucket);
  const aIdx = VALID_BUCKETS.indexOf(actualBucket);
  if (pIdx !== -1 && aIdx !== -1 && Math.abs(pIdx - aIdx) === 1) {
    return { points: 3, actualBucket };
  }
  return { points: 0, actualBucket };
}

export function getOverFromLegalBalls(legalBallsBefore) {
  const safe = Math.max(0, Number(legalBallsBefore) || 0);
  return Math.floor(safe / 6) + 1;
}

export function computeInningsStats(balls, inningsNum, battingTeamShort, bowlingTeamShort) {
  const innBalls = balls.filter((b) => b.innings === inningsNum);
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 };

  const battersMap = new Map();
  const bowlersMap = new Map();
  const fallOfWickets = [];
  const overRuns = new Map();

  for (const b of innBalls) {
    runs += b.total_runs;
    if (b.is_legal) legalBalls += 1;
    if (b.is_wicket) {
      wickets += 1;
      fallOfWickets.push({
        wicket: wickets,
        runs,
        overs: computeOversString(legalBalls),
        batter: b.dismissed_batter || b.batter,
        type: b.wicket_type || 'caught',
        bowler: b.bowler,
        seq: b.seq
      });
    }

    if (b.extra_type === 'wide') extras.wides += b.runs_extra;
    if (b.extra_type === 'noball') extras.noballs += b.runs_extra;
    if (b.extra_type === 'bye') extras.byes += b.runs_extra;
    if (b.extra_type === 'legbye') extras.legbyes += b.runs_extra;
    extras.total += b.runs_extra;

    overRuns.set(b.over_num, (overRuns.get(b.over_num) || 0) + b.total_runs);

    // Batter stats
    if (!battersMap.has(b.batter)) {
      battersMap.set(b.batter, {
        name: b.batter,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
        dismissal: 'not out',
        strikeRate: 0
      });
    }
    const bat = battersMap.get(b.batter);
    if (b.extra_type !== 'wide') bat.balls += 1;
    bat.runs += b.runs_bat;
    if (b.runs_bat === 4) bat.fours += 1;
    if (b.runs_bat === 6) bat.sixes += 1;
    if (b.is_wicket && (b.dismissed_batter || b.batter) === b.batter) {
      bat.out = true;
      bat.dismissal = `${b.wicket_type || 'out'} b ${b.bowler}`;
    }
    bat.strikeRate = bat.balls > 0 ? Number(((bat.runs / bat.balls) * 100).toFixed(1)) : 0;

    // Bowler stats
    if (!bowlersMap.has(b.bowler)) {
      bowlersMap.set(b.bowler, {
        name: b.bowler,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        dots: 0,
        economy: 0
      });
    }
    const bowl = bowlersMap.get(b.bowler);
    if (b.is_legal) bowl.legalBalls += 1;
    if (b.extra_type !== 'bye' && b.extra_type !== 'legbye') {
      bowl.runs += b.total_runs;
    }
    if (b.is_wicket && b.wicket_type !== 'run out') bowl.wickets += 1;
    if (b.is_legal && b.total_runs === 0 && !b.is_wicket) bowl.dots += 1;
    bowl.overs = computeOversString(bowl.legalBalls);
    bowl.economy = bowl.legalBalls > 0 ? Number(((bowl.runs / bowl.legalBalls) * 6).toFixed(2)) : 0;
  }

  const battingCard = Array.from(battersMap.values());
  const bowlingCard = Array.from(bowlersMap.values());

  const topScorer =
    battingCard.length > 0
      ? [...battingCard].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
      : null;

  const bestBowler =
    bowlingCard.length > 0
      ? [...bowlingCard].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]
      : null;

  const completedOvers = Math.floor(legalBalls / 6);
  const currentOver = completedOvers + 1;
  const currentOverBalls = innBalls.filter((b) => b.over_num === currentOver);

  // Determine active batters, partnership, and bowler
  const lastBall = innBalls[innBalls.length - 1] || null;
  const activeBatters = battingCard.filter((b) => !b.out).slice(-2);

  let partnershipRuns = 0;
  let partnershipBalls = 0;
  for (let i = innBalls.length - 1; i >= 0; i--) {
    const b = innBalls[i];
    if (b.is_wicket) break;
    partnershipRuns += b.total_runs;
    if (b.extra_type !== 'wide') partnershipBalls += 1;
  }
  const partnership = {
    runs: partnershipRuns,
    balls: partnershipBalls,
    batters: activeBatters.map((b) => b.name),
    runRate: partnershipBalls > 0 ? Number(((partnershipRuns / partnershipBalls) * 6).toFixed(2)) : 0
  };

  return {
    innings: inningsNum,
    battingTeam: battingTeamShort,
    bowlingTeam: bowlingTeamShort,
    runs,
    wickets,
    legalBalls,
    overs: computeOversString(legalBalls),
    runRate: computeRunRate(runs, legalBalls),
    extras,
    battingCard,
    bowlingCard,
    topScorer,
    bestBowler,
    fallOfWickets,
    completedOvers,
    currentOver,
    currentOverBalls,
    overRuns: Object.fromEntries(overRuns),
    activeBatters,
    partnership,
    currentBowler: lastBall ? lastBall.bowler : null,
    totalBallsRecorded: innBalls.length
  };
}

export function computeScorecard(match, balls, summaries = []) {
  const firstBatting = match.batting_first || match.team_a_short;
  const firstBowling = firstBatting === match.team_a_short ? match.team_b_short : match.team_a_short;

  const inn1 = computeInningsStats(balls, 1, firstBatting, firstBowling);
  const inn2 = computeInningsStats(balls, 2, firstBowling, firstBatting);
  const activeInnings = match.current_innings === 2 ? inn2 : inn1;

  const target = match.current_innings === 2 ? inn1.runs + 1 : null;
  const ballsRemaining =
    match.current_innings === 2 ? Math.max(0, match.total_overs * 6 - inn2.legalBalls) : null;
  const runsNeeded = target !== null ? Math.max(0, target - inn2.runs) : null;
  const requiredRunRate =
    target !== null && ballsRemaining !== null && ballsRemaining > 0
      ? Number(((runsNeeded / ballsRemaining) * 6).toFixed(2))
      : null;

  // Determine next predictable over (strictly not started yet)
  let nextPredictableOver = activeInnings.currentOver + 1;
  if (activeInnings.currentOverBalls.length === 0) {
    nextPredictableOver = activeInnings.currentOver;
  }
  if (nextPredictableOver > match.total_overs) {
    nextPredictableOver = null;
  }

  const lastSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;

  return {
    match: {
      id: match.id,
      title: match.title,
      teamA: match.team_a,
      teamAShort: match.team_a_short,
      teamB: match.team_b,
      teamBShort: match.team_b_short,
      venue: match.venue,
      format: match.format,
      totalOvers: match.total_overs,
      status: match.status,
      toss: match.toss,
      currentInnings: match.current_innings,
      battingTeam: activeInnings.battingTeam,
      bowlingTeam: activeInnings.bowlingTeam,
      result: match.result,
      cycle: match.cycle
    },
    lastSeq,
    score: {
      runs: activeInnings.runs,
      wickets: activeInnings.wickets,
      overs: activeInnings.overs,
      legalBalls: activeInnings.legalBalls,
      runRate: activeInnings.runRate,
      target,
      runsNeeded,
      ballsRemaining,
      requiredRunRate
    },
    nextPredictableOver,
    innings: [inn1, inn2],
    activeInnings,
    recentBalls: [...balls].slice(-18).reverse(),
    summaries
  };
}

export function formatBallLabel(ball) {
  if (ball.is_wicket) return 'W';
  if (ball.extra_type === 'wide') return `${ball.total_runs}Wd`;
  if (ball.extra_type === 'noball') return `${ball.total_runs}Nb`;
  if (ball.extra_type === 'bye') return `${ball.total_runs}B`;
  if (ball.extra_type === 'legbye') return `${ball.total_runs}Lb`;
  return String(ball.total_runs);
}

/**
 * Transparent baseline prediction model derived strictly from real match state.
 * Never invents external stats.
 */
export function computeMatchInsights(scorecard) {
  const { match, score, activeInnings, innings } = scorecard;
  const totalBalls = Math.max(6, match.totalOvers * 6);
  const ballsBowled = activeInnings.legalBalls;
  const ballsLeft = Math.max(0, totalBalls - ballsBowled);
  const wicketsInHand = Math.max(0, 10 - activeInnings.wickets);
  const battingTeam = activeInnings.battingTeam;
  const bowlingTeam = activeInnings.bowlingTeam;

  let battingWinProb = 50;
  let projectedScore = activeInnings.runs;
  const insights = [];

  if (match.status === 'completed') {
    const inn1 = innings[0];
    const inn2 = innings[1];
    if (inn2.runs > inn1.runs) {
      battingWinProb = 100;
    } else if (inn1.runs > inn2.runs) {
      battingWinProb = 0;
    } else {
      battingWinProb = 50;
    }
    projectedScore = activeInnings.runs;
    insights.push(match.result || 'Match completed.');
  } else if (match.currentInnings === 1) {
    // Baseline 1st innings par for a T6 is ~9.5 runs/over
    const parRate = 9.5;
    const expectedTotal = match.totalOvers * parRate;
    const currentRate = ballsBowled > 0 ? activeInnings.runRate : parRate;
    const resourceFactor = 0.55 + 0.45 * (wicketsInHand / 10);
    const remainingRate = ((currentRate * 0.6) + (parRate * 0.4)) * resourceFactor;
    projectedScore = Math.round(activeInnings.runs + (ballsLeft / 6) * remainingRate);

    // Win probability relative to par score
    const diffFromPar = projectedScore - expectedTotal;
    const wicketAdj = (wicketsInHand - 7) * 2.5;
    battingWinProb = Math.round(Math.max(10, Math.min(90, 50 + diffFromPar * 1.4 + wicketAdj)));

    insights.push(
      `Projected 1st innings total: ${projectedScore} (based on current RR ${score.runRate.toFixed(2)} and ${wicketsInHand} wickets in hand).`
    );
    if (activeInnings.partnership && activeInnings.partnership.balls > 0) {
      insights.push(
        `Current partnership: ${activeInnings.partnership.runs} runs off ${activeInnings.partnership.balls} balls (RR ${activeInnings.partnership.runRate.toFixed(2)}).`
      );
    }
    if (projectedScore >= expectedTotal + 8) {
      insights.push(`${battingTeam} are ahead of the baseline par (${Math.round(expectedTotal)}).`);
    } else if (projectedScore <= expectedTotal - 8) {
      insights.push(`${bowlingTeam} are restricting scoring below baseline par (${Math.round(expectedTotal)}).`);
    } else {
      insights.push(`Evenly poised around the baseline par score (${Math.round(expectedTotal)}).`);
    }
  } else {
    // 2nd innings chase model (capped at target — a chasing team stops once target is reached!)
    const runsNeeded = Math.max(0, score.runsNeeded ?? 0);
    const targetScore = score.target ?? (activeInnings.runs + runsNeeded);
    const rrr = score.requiredRunRate ?? 0;
    const crr = score.runRate;
    const rawProjected =
      ballsBowled > 0 ? Math.round(activeInnings.runs + (ballsLeft / 6) * crr) : activeInnings.runs;
    projectedScore = Math.min(targetScore, rawProjected);

    if (runsNeeded === 0) {
      battingWinProb = 100;
      projectedScore = activeInnings.runs;
    } else if (ballsLeft === 0 || wicketsInHand === 0) {
      battingWinProb = 0;
      projectedScore = activeInnings.runs;
    } else if (runsNeeded <= 6 && wicketsInHand >= 2 && ballsLeft >= 3) {
      battingWinProb = 96;
    } else if (runsNeeded <= 12 && wicketsInHand >= 4 && ballsLeft >= 6) {
      battingWinProb = 90;
    } else {
      const rateDiff = crr - rrr;
      const wicketAdj = (wicketsInHand - 6) * 5;
      const pressureAdj = rrr > 14 ? -18 : rrr > 11 ? -8 : rrr < 7 ? 12 : 0;
      battingWinProb = Math.round(Math.max(5, Math.min(95, 50 + rateDiff * 6 + wicketAdj + pressureAdj)));
    }

    insights.push(
      `${battingTeam} need ${runsNeeded} runs in ${ballsLeft} balls (RRR ${rrr.toFixed(2)} vs CRR ${crr.toFixed(2)}).`
    );
    if (activeInnings.partnership && activeInnings.partnership.balls > 0) {
      insights.push(
        `Current stand: ${activeInnings.partnership.runs} runs off ${activeInnings.partnership.balls} balls.`
      );
    }
    if (rrr <= crr && wicketsInHand >= 5) {
      insights.push(`${battingTeam} control the chase with ${wicketsInHand} wickets in hand.`);
    } else if (rrr > crr + 3 || wicketsInHand <= 3) {
      insights.push(`${bowlingTeam} hold the advantage under rising scoreboard pressure.`);
    } else {
      insights.push('Tight chase — one big over or wicket could swing the match.');
    }
  }

  return {
    model: 'baseline-v1 (transparent formula)',
    battingTeam,
    bowlingTeam,
    winProbability: {
      [battingTeam]: battingWinProb,
      [bowlingTeam]: 100 - battingWinProb
    },
    projectedScore,
    currentRunRate: score.runRate,
    requiredRunRate: score.requiredRunRate,
    target: score.target,
    runsNeeded: score.runsNeeded,
    ballsRemaining: ballsLeft,
    wicketsInHand,
    partnership: activeInnings.partnership || { runs: 0, balls: 0, batters: [], runRate: 0 },
    insights: insights.slice(0, 4),
    lastSeq: scorecard.lastSeq,
    generatedAt: Date.now()
  };
}
