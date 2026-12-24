import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/index.js';

test('Demo match lifecycle: innings 1 -> innings 2 -> final result -> clean cycle 2 reset', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-cycle-'));
  const dbPath = path.join(tmpDir, 'cycle.db');
  const ctx = createApp({ dbPath, startSimulator: false });

  try {
    // --- Cycle 1, Innings 1: 36 legal balls of 2 runs = 72/0 (6.0 ov) ---
    for (let i = 0; i < 36; i++) {
      const res = ctx.simulator.stepMatch('demo', { runs: 2 });
      if (i < 35) {
        assert.equal(res.scorecard.match.status, 'live');
        assert.equal(res.scorecard.match.currentInnings, 1);
        assert.equal(res.scorecard.match.result, null);
      }
    }
    const afterInn1 = ctx.db.getMatch('demo');
    assert.equal(afterInn1.cycle, 1);
    assert.equal(afterInn1.current_innings, 2);
    assert.equal(afterInn1.status, 'live');
    assert.equal(afterInn1.result, null);

    // --- Cycle 1, Innings 2: chase 73 with 13 sixes (78/0 in 2.1 ov) ---
    let finalStep = null;
    for (let i = 0; i < 13; i++) {
      finalStep = ctx.simulator.stepMatch('demo', { runs: 6 });
      if (i < 12) {
        assert.equal(finalStep.scorecard.match.status, 'live');
        assert.equal(finalStep.scorecard.match.result, null);
      }
    }
    assert.equal(finalStep.scorecard.match.status, 'completed');
    assert.equal(finalStep.scorecard.match.result, 'AUS won by 10 wickets');
    assert.equal(finalStep.scorecard.score.target, 73);
    assert.equal(finalStep.scorecard.score.runs, 78);
    assert.equal(finalStep.scorecard.innings[0].runs, 72);
    assert.equal(finalStep.scorecard.innings[1].runs, 78);

    // --- Trigger cycle 2: must NOT mix cycle 1 balls or jump to innings 2 ---
    const firstBallCycle2 = ctx.simulator.stepMatch('demo', { runs: 4 });
    assert.equal(firstBallCycle2.scorecard.match.cycle, 2);
    assert.equal(firstBallCycle2.scorecard.match.status, 'live');
    assert.equal(firstBallCycle2.scorecard.match.result, null);
    assert.equal(firstBallCycle2.scorecard.match.currentInnings, 1);
    assert.equal(firstBallCycle2.scorecard.match.battingTeam, 'AUS');
    assert.equal(firstBallCycle2.ball.seq, 1);
    assert.equal(firstBallCycle2.ball.innings, 1);
    assert.equal(firstBallCycle2.ball.over, 1);
    assert.equal(firstBallCycle2.ball.ballInOver, 1);
    assert.equal(firstBallCycle2.scorecard.score.runs, 4);
    assert.equal(firstBallCycle2.scorecard.score.overs, '0.1');
    assert.equal(firstBallCycle2.scorecard.score.target, null);
    assert.equal(ctx.db.getAllBalls('demo').length, 1);
    assert.equal(ctx.db.getInningsSummaries('demo').length, 0);
  } finally {
    ctx.simulator.stopDemoLoop();
    ctx.hub.close();
    ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
