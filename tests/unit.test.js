import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeOversString,
  computeRunRate,
  getBucketForRuns,
  scorePrediction,
  computeInningsStats,
  computeMatchInsights
} from '../server/cricket.js';
import { hashPassword, verifyPassword, signToken, verifyToken } from '../server/auth.js';
import { moderateChatMessage, answerMatchQuestion, generateBallCommentary } from '../server/ai.js';
import { config } from '../server/config.js';

test('computeOversString handles legal balls only', () => {
  assert.equal(computeOversString(0), '0.0');
  assert.equal(computeOversString(1), '0.1');
  assert.equal(computeOversString(5), '0.5');
  assert.equal(computeOversString(6), '1.0');
  assert.equal(computeOversString(14), '2.2');
});

test('computeRunRate computes exact run rate', () => {
  assert.equal(computeRunRate(0, 0), 0);
  assert.equal(computeRunRate(12, 6), 12);
  assert.equal(computeRunRate(15, 10), 9);
  assert.equal(computeRunRate(25, 18), 8.33);
});

test('prediction buckets and scoring rules (10 exact / 3 adjacent / 0 miss)', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');

  assert.equal(scorePrediction('0-5', 4).points, 10);
  assert.equal(scorePrediction('6-10', 8).points, 10);
  assert.equal(scorePrediction('11+', 15).points, 10);

  assert.equal(scorePrediction('0-5', 7).points, 3);
  assert.equal(scorePrediction('6-10', 3).points, 3);
  assert.equal(scorePrediction('6-10', 14).points, 3);
  assert.equal(scorePrediction('11+', 9).points, 3);

  assert.equal(scorePrediction('0-5', 12).points, 0);
  assert.equal(scorePrediction('11+', 2).points, 0);
});

test('computeInningsStats ignores wides/noballs in overs count', () => {
  const balls = [
    { seq: 1, innings: 1, over_num: 1, is_legal: true, extra_type: null, runs_bat: 4, runs_extra: 0, total_runs: 4, is_wicket: false, batter: 'Rohit Sharma', bowler: 'Mitchell Starc' },
    { seq: 2, innings: 1, over_num: 1, is_legal: false, extra_type: 'wide', runs_bat: 0, runs_extra: 1, total_runs: 1, is_wicket: false, batter: 'Rohit Sharma', bowler: 'Mitchell Starc' },
    { seq: 3, innings: 1, over_num: 1, is_legal: true, extra_type: null, runs_bat: 0, runs_extra: 0, total_runs: 0, is_wicket: true, wicket_type: 'bowled', dismissed_batter: 'Rohit Sharma', batter: 'Rohit Sharma', bowler: 'Mitchell Starc' }
  ];
  const stats = computeInningsStats(balls, 1, 'IND', 'AUS');
  assert.equal(stats.runs, 5);
  assert.equal(stats.wickets, 1);
  assert.equal(stats.legalBalls, 2);
  assert.equal(stats.overs, '0.2');
  assert.equal(stats.extras.wides, 1);
  assert.equal(stats.topScorer.name, 'Rohit Sharma');
  assert.equal(stats.bestBowler.name, 'Mitchell Starc');
});

test('password hashing and JWT sign/verify', () => {
  const hash = hashPassword('supersecret');
  assert.equal(verifyPassword('supersecret', hash), true);
  assert.equal(verifyPassword('wrong', hash), false);

  const token = signToken({ sub: 'u_123', role: 'fan' }, 'test-secret', 60);
  const decoded = verifyToken(token, 'test-secret');
  assert.equal(decoded.sub, 'u_123');
  assert.equal(decoded.role, 'fan');
  assert.equal(verifyToken(token, 'wrong-secret'), null);
});

test('AI chat moderation blocks abusive messages and allows normal banter', async () => {
  const blocked = await moderateChatMessage('you are a fucking idiot');
  assert.equal(blocked.allowed, false);

  const allowed = await moderateChatMessage('What a shot by Kohli! IND all the way!');
  assert.equal(allowed.allowed, true);
});

test('Ask the match refuses out-of-scope questions without inventing numbers', async () => {
  const dummyScorecard = {
    lastSeq: 2,
    score: { target: null, runsNeeded: null, ballsRemaining: null, requiredRunRate: null },
    innings: [
      { innings: 1, battingTeam: 'IND', runs: 10, wickets: 0, overs: '0.2', runRate: 30, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 }, battingCard: [{ name: 'Rohit Sharma', runs: 10, balls: 2, fours: 1, sixes: 1, strikeRate: 500, dismissal: 'not out' }], bowlingCard: [], fallOfWickets: [] },
      { innings: 2, battingTeam: 'AUS', runs: 0, wickets: 0, overs: '0.0', runRate: 0, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 }, battingCard: [], bowlingCard: [], fallOfWickets: [] }
    ],
    activeInnings: { innings: 1, battingTeam: 'IND', runs: 10, wickets: 0, overs: '0.2', runRate: 30, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 }, battingCard: [{ name: 'Rohit Sharma', runs: 10, balls: 2, fours: 1, sixes: 1, strikeRate: 500, dismissal: 'not out' }], bowlingCard: [], fallOfWickets: [] }
  };

  const weather = await answerMatchQuestion('What is the weather forecast?', dummyScorecard, [{ seq: 1 }]);
  assert.equal(weather.refused, true);

  const topScorer = await answerMatchQuestion('Who is the top scorer?', dummyScorecard, [{ seq: 1 }]);
  assert.equal(topScorer.refused, false);
  assert.match(topScorer.answer, /Rohit Sharma/);
  assert.match(topScorer.answer, /10/);
});

test('partnership and baseline win probability insights are computed strictly from state', () => {
  const balls = [
    { seq: 1, innings: 1, over_num: 1, is_legal: true, extra_type: null, runs_bat: 4, runs_extra: 0, total_runs: 4, is_wicket: false, batter: 'Rohit Sharma', bowler: 'Mitchell Starc' },
    { seq: 2, innings: 1, over_num: 1, is_legal: true, extra_type: null, runs_bat: 0, runs_extra: 0, total_runs: 0, is_wicket: true, wicket_type: 'bowled', dismissed_batter: 'Rohit Sharma', batter: 'Rohit Sharma', bowler: 'Mitchell Starc' },
    { seq: 3, innings: 1, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Virat Kohli', bowler: 'Mitchell Starc' },
    { seq: 4, innings: 1, over_num: 1, is_legal: true, extra_type: null, runs_bat: 2, runs_extra: 0, total_runs: 2, is_wicket: false, batter: 'Virat Kohli', bowler: 'Mitchell Starc' }
  ];
  const inn1 = computeInningsStats(balls, 1, 'IND', 'AUS');
  assert.equal(inn1.partnership.runs, 8);
  assert.equal(inn1.partnership.balls, 2);

  const insights = computeMatchInsights({
    match: { totalOvers: 6, status: 'live', currentInnings: 1, result: null },
    lastSeq: 4,
    score: { runs: 12, wickets: 1, overs: '0.4', legalBalls: 4, runRate: 18, target: null, runsNeeded: null, ballsRemaining: null, requiredRunRate: null },
    innings: [inn1, computeInningsStats([], 2, 'AUS', 'IND')],
    activeInnings: inn1
  });
  assert.equal(insights.winProbability.IND + insights.winProbability.AUS, 100);
  assert.ok(insights.projectedScore >= 12);
  assert.ok(insights.insights.length >= 2);
});

test('2nd innings chase projection is capped at target and win prob reflects nearly won chase', () => {
  const inn1 = computeInningsStats(
    [{ seq: 1, innings: 1, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Rohit Sharma', bowler: 'Mitchell Starc' }],
    1,
    'IND',
    'AUS'
  );
  const inn2 = computeInningsStats(
    [
      { seq: 2, innings: 2, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Travis Head', bowler: 'Jasprit Bumrah' },
      { seq: 3, innings: 2, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Travis Head', bowler: 'Jasprit Bumrah' },
      { seq: 4, innings: 2, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Travis Head', bowler: 'Jasprit Bumrah' },
      { seq: 5, innings: 2, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Travis Head', bowler: 'Jasprit Bumrah' },
      { seq: 6, innings: 2, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Travis Head', bowler: 'Jasprit Bumrah' },
      { seq: 7, innings: 2, over_num: 1, is_legal: true, extra_type: null, runs_bat: 6, runs_extra: 0, total_runs: 6, is_wicket: false, batter: 'Travis Head', bowler: 'Jasprit Bumrah' }
    ],
    2,
    'AUS',
    'IND'
  );
  const insights = computeMatchInsights({
    match: { totalOvers: 6, status: 'live', currentInnings: 2, result: null },
    lastSeq: 7,
    score: { runs: 36, wickets: 2, overs: '3.0', legalBalls: 18, runRate: 12, target: 37, runsNeeded: 1, ballsRemaining: 18, requiredRunRate: 0.33 },
    innings: [inn1, inn2],
    activeInnings: inn2
  });
  assert.equal(insights.projectedScore, 37);
  assert.ok(insights.winProbability.AUS >= 95);
  assert.equal(insights.winProbability.AUS + insights.winProbability.IND, 100);
});

test('Mocked Gemini AI commentary and Q&A anti-hallucination guardrails (no paid API calls)', async () => {
  const prevKey = config.llm.geminiKey;
  const prevFetch = globalThis.fetch;

  const dummyBall = {
    seq: 5,
    over: 1,
    ballInOver: 5,
    bowler: 'Mitchell Starc',
    batter: 'Virat Kohli',
    runsBat: 6,
    runsExtra: 0,
    totalRuns: 6,
    extraType: null,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null
  };

  const dummyScorecard = {
    match: { title: 'IND vs AUS', venue: 'Wankhede', status: 'live', result: null, currentInnings: 1 },
    lastSeq: 5,
    score: { runs: 10, wickets: 0, overs: '0.2', runRate: 30, target: null, runsNeeded: null, ballsRemaining: null, requiredRunRate: null },
    innings: [
      { innings: 1, battingTeam: 'IND', runs: 10, wickets: 0, overs: '0.2', runRate: 30, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 }, battingCard: [{ name: 'Virat Kohli', runs: 10, balls: 2, fours: 1, sixes: 1, strikeRate: 500, dismissal: 'not out' }], bowlingCard: [], fallOfWickets: [], topScorer: { name: 'Virat Kohli', runs: 10, balls: 2, fours: 1, sixes: 1, strikeRate: 500 }, bestBowler: null },
      { innings: 2, battingTeam: 'AUS', runs: 0, wickets: 0, overs: '0.0', runRate: 0, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 }, battingCard: [], bowlingCard: [], fallOfWickets: [], topScorer: null, bestBowler: null }
    ],
    activeInnings: { innings: 1, battingTeam: 'IND', runs: 10, wickets: 0, overs: '0.2', runRate: 30, extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0, total: 0 }, battingCard: [{ name: 'Virat Kohli', runs: 10, balls: 2, fours: 1, sixes: 1, strikeRate: 500, dismissal: 'not out' }], bowlingCard: [], fallOfWickets: [] }
  };

  try {
    config.llm.geminiKey = 'mock-gemini-key';

    // 1. Grounded LLM response is accepted
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Virat Kohli launches Starc for a huge 6!' }] } }]
      })
    });
    const commOk = await generateBallCommentary(dummyBall, { scoreText: 'IND 10/0' });
    assert.equal(commOk.source, 'gemini');
    assert.match(commOk.text, /6/);

    // 2. Hallucinated LLM response with invented number (999) is rejected & falls back
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: 'Virat Kohli is on 999 runs off 2 balls.' }] } }]
      })
    });
    const qaHallucinated = await answerMatchQuestion('Who is the top scorer?', dummyScorecard, [dummyBall]);
    assert.equal(qaHallucinated.source, 'grounded-fallback-verified');
    assert.doesNotMatch(qaHallucinated.answer, /999/);
    assert.match(qaHallucinated.answer, /10/);

    // 3. API failure (HTTP 500) falls back gracefully without throwing
    globalThis.fetch = async () => ({ ok: false, status: 500 });
    const commFallback = await generateBallCommentary(dummyBall, { scoreText: 'IND 10/0' });
    assert.equal(commFallback.source, 'grounded');
    assert.match(commFallback.text, /SIX/i);
  } finally {
    config.llm.geminiKey = prevKey;
    globalThis.fetch = prevFetch;
  }
});
