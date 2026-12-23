import { config } from './config.js';
import { formatBallLabel, computeMatchInsights } from './cricket.js';

const PROFANITY_AND_ABUSE_PATTERNS = [
  /\b(fuck|fucking|fucker|shit|bitch|asshole|bastard|dickhead|slut|whore|cunt|motherfucker|mc|bc|madarchod|bhenchod|chutiya|gandu|harami|kutta|kamina)\b/i,
  /\b(kill yourself|kys|i will kill you|die you|go die|terrorist|rape)\b/i,
  /\b(idiot|stupid moron|loser scum|hate you all|scam link|free money click)\b/i
];

function getActiveLlmProvider() {
  if (config.llm.geminiKey) return 'gemini';
  if (config.llm.groqKey) return 'groq';
  if (config.llm.openRouterKey) return 'openrouter';
  return null;
}

async function callLlmText({ system, user, maxTokens = 160, timeoutMs = 4500 }) {
  const provider = getActiveLlmProvider();
  if (!provider) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.llm.geminiModel}:generateContent?key=${config.llm.geminiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: { temperature: 0.25, maxOutputTokens: maxTokens }
        })
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const endpoint =
      provider === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
    const key = provider === 'groq' ? config.llm.groqKey : config.llm.openRouterKey;
    const model = provider === 'groq' ? config.llm.groqModel : config.llm.openRouterModel;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.25,
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Extract numeric tokens from a string for anti-hallucination verification.
 */
function extractNumbers(text) {
  const matches = String(text || '').match(/\d+(?:\.\d+)?/g);
  return matches ? matches.map((m) => m.replace(/\.0+$/, '')) : [];
}

function allNumbersGrounded(answer, allowedNumbersSet) {
  const found = extractNumbers(answer);
  for (const num of found) {
    if (!allowedNumbersSet.has(num)) {
      return { ok: false, badNumber: num };
    }
  }
  return { ok: true };
}

function buildAllowedNumbersSet(snapshot) {
  const set = new Set();
  const walk = (val) => {
    if (typeof val === 'number' && Number.isFinite(val)) {
      set.add(String(val));
      set.add(String(Math.round(val)));
      set.add(val.toFixed(1).replace(/\.0$/, ''));
      set.add(val.toFixed(2).replace(/\.0+$/, ''));
    } else if (typeof val === 'string') {
      for (const n of extractNumbers(val)) set.add(n);
    } else if (Array.isArray(val)) {
      val.forEach(walk);
    } else if (val && typeof val === 'object') {
      Object.values(val).forEach(walk);
    }
  };
  walk(snapshot);
  return set;
}

/**
 * Grounded one-line commentary generated strictly from ball data.
 */
export async function generateBallCommentary(ball, context = {}) {
  const label = formatBallLabel(ball);
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;

  const fallbackLine = (() => {
    const scoreTag = context.scoreText ? ` (${context.scoreText})` : '';
    if (ball.isWicket) {
      const wt = ball.wicketType || 'out';
      return `${overLabel} ${ball.bowler} to ${ball.batter}: WICKET! ${ball.dismissedBatter || ball.batter} is ${wt}!${scoreTag}`;
    }
    if (ball.extraType === 'wide') {
      return `${overLabel} ${ball.bowler} to ${ball.batter}: Wide ball, ${ball.totalRuns} extra run${ball.totalRuns === 1 ? '' : 's'}.${scoreTag}`;
    }
    if (ball.extraType === 'noball') {
      return `${overLabel} ${ball.bowler} to ${ball.batter}: No-ball! ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} added.${scoreTag}`;
    }
    if (ball.runsBat === 6) {
      return `${overLabel} ${ball.bowler} to ${ball.batter}: SIX! Dispatched cleanly for 6 runs!${scoreTag}`;
    }
    if (ball.runsBat === 4) {
      return `${overLabel} ${ball.bowler} to ${ball.batter}: FOUR! Driven firmly to the rope.${scoreTag}`;
    }
    if (ball.totalRuns === 0) {
      return `${overLabel} ${ball.bowler} to ${ball.batter}: Dot ball, tight line keeps the pressure on.${scoreTag}`;
    }
    return `${overLabel} ${ball.bowler} to ${ball.batter}: ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} taken${ball.extraType ? ` (${ball.extraType})` : ''}.${scoreTag}`;
  })();

  if (!getActiveLlmProvider()) {
    return { text: fallbackLine, source: 'grounded' };
  }

  const factPacket = {
    over: overLabel,
    bowler: ball.bowler,
    batter: ball.batter,
    label,
    runsBat: ball.runsBat,
    runsExtra: ball.runsExtra,
    totalRuns: ball.totalRuns,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter
  };

  const llmText = await callLlmText({
    system:
      'You are a concise cricket commentator. Write exactly ONE short, lively sentence using ONLY the facts provided in JSON. Do not invent any player name, shot distance, speed, stadium event, or number not in the JSON.',
    user: JSON.stringify(factPacket),
    maxTokens: 60,
    timeoutMs: 3500
  });

  if (!llmText) return { text: fallbackLine, source: 'grounded' };
  const clean = llmText.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '');
  const allowed = buildAllowedNumbersSet(factPacket);
  if (!allNumbersGrounded(clean, allowed).ok || clean.length > 220) {
    return { text: fallbackLine, source: 'grounded' };
  }
  return { text: clean, source: getActiveLlmProvider() };
}

/**
 * Chat moderation: fast deterministic filter + optional LLM abuse classifier.
 */
export async function moderateChatMessage(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) {
    return { allowed: false, reason: 'Message cannot be empty.', source: 'rules' };
  }
  if (trimmed.length > 300) {
    return { allowed: false, reason: 'Message exceeds 300 character limit.', source: 'rules' };
  }
  if (/(.)\1{9,}/.test(trimmed)) {
    return { allowed: false, reason: 'Message flagged as spam (repeated characters).', source: 'rules' };
  }
  for (const pattern of PROFANITY_AND_ABUSE_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation: abusive or inappropriate language is not allowed.',
        source: 'rules'
      };
    }
  }

  if (getActiveLlmProvider()) {
    const verdict = await callLlmText({
      system:
        'You are a strict chat moderator for a family-friendly cricket match chat. Reply with exactly "ALLOW" or "BLOCK: <short reason>". Block harassment, hate speech, profanity, slurs, threats, or spam. Allow normal sports banter.',
      user: trimmed,
      maxTokens: 30,
      timeoutMs: 3000
    });
    if (verdict && verdict.toUpperCase().startsWith('BLOCK')) {
      const reason = verdict.replace(/^BLOCK\s*:?\s*/i, '').trim() || 'Abusive or inappropriate content.';
      return { allowed: false, reason: `Message blocked by AI moderation: ${reason}`, source: getActiveLlmProvider() };
    }
  }

  return { allowed: true, source: getActiveLlmProvider() || 'rules' };
}

function deterministicMatchAnswer(question, scorecard, balls) {
  const q = String(question || '').toLowerCase().trim();
  const active = scorecard.activeInnings;
  const inn1 = scorecard.innings[0];
  const inn2 = scorecard.innings[1];
  const allBatters = [...inn1.battingCard, ...inn2.battingCard];
  const allBowlers = [...inn1.bowlingCard, ...inn2.bowlingCard];

  // Out-of-scope refusal rules (never invent data we don't store)
  const outOfScopePatterns = [
    /\b(weather|rain|temperature|humidity|forecast|wind)\b/,
    /\b(ticket|price|seat|broadcast|channel|tv|streaming)\b/,
    /\b(who will win|predict|win probability|odds|betting|dream11|fantasy)\b/,
    /\b(speed|kmph|mph|ball speed|exit velocity|distance|meters|metres|hawk ?eye|drs)\b/,
    /\b(umpire|referee|coach|owner|salary|net worth|age|wife|career|world cup history|last year|previous match)\b/
  ];
  for (const pat of outOfScopePatterns) {
    if (pat.test(q)) {
      return {
        answer:
          "I can't answer that from the stored match data. I only have recorded ball-by-ball deliveries, scores, batting/bowling figures, extras, and fall of wickets for this match.",
        grounded: true,
        refused: true,
        citations: ['scope-guard']
      };
    }
  }

  if (balls.length === 0) {
    return {
      answer: 'No deliveries have been recorded in this match yet, so I cannot report stats yet.',
      grounded: true,
      refused: true,
      citations: ['empty-match']
    };
  }

  // Specific player lookup (match any player name present in DB)
  for (const bat of allBatters) {
    const parts = bat.name.toLowerCase().split(' ');
    const lastName = parts[parts.length - 1];
    if (q.includes(bat.name.toLowerCase()) || (lastName.length >= 4 && q.includes(lastName))) {
      const bowl = allBowlers.find((bw) => bw.name === bat.name);
      const batText = `${bat.name} has scored ${bat.runs} run${bat.runs === 1 ? '' : 's'} off ${bat.balls} ball${bat.balls === 1 ? '' : 's'} (${bat.fours} fours, ${bat.sixes} sixes, SR ${bat.strikeRate}, ${bat.dismissal}).`;
      const bowlText = bowl
        ? ` With the ball: ${bowl.wickets} wicket${bowl.wickets === 1 ? '' : 's'} for ${bowl.runs} runs in ${bowl.overs} overs (Econ ${bowl.economy}).`
        : '';
      return {
        answer: batText + bowlText,
        grounded: true,
        refused: false,
        citations: [`batter:${bat.name}`]
      };
    }
  }

  for (const bowl of allBowlers) {
    const parts = bowl.name.toLowerCase().split(' ');
    const lastName = parts[parts.length - 1];
    if (q.includes(bowl.name.toLowerCase()) || (lastName.length >= 4 && q.includes(lastName))) {
      return {
        answer: `${bowl.name} has bowled ${bowl.overs} overs, conceding ${bowl.runs} runs and taking ${bowl.wickets} wicket${bowl.wickets === 1 ? '' : 's'} (Econ ${bowl.economy}, ${bowl.dots} dots).`,
        grounded: true,
        refused: false,
        citations: [`bowler:${bowl.name}`]
      };
    }
  }

  // Winning probability / projected score (from transparent baseline model)
  if (/\b(win prob|winning prob|chance|probability|projected|forecast score|par score|who is ahead)\b/.test(q)) {
    const ins = computeMatchInsights(scorecard);
    const teams = Object.entries(ins.winProbability)
      .map(([t, p]) => `${t}: ${p}%`)
      .join(', ');
    return {
      answer: `Live baseline win probability — ${teams}. Projected score for ${ins.battingTeam}: ${ins.projectedScore} (model: ${ins.model}).`,
      grounded: true,
      refused: false,
      citations: [`model:${ins.model}`, `lastSeq:${scorecard.lastSeq}`]
    };
  }

  // Who is batting now / crease / partnership
  if (/\b(who is batting|batting now|on strike|at the crease|current batter|current batsman|partnership|stand)\b/.test(q)) {
    const batters = active.activeBatters || [];
    const batStr = batters.length
      ? batters.map((b) => `${b.name} ${b.runs}(${b.balls})`).join(' and ')
      : 'no active batters recorded';
    const part = active.partnership
      ? ` Current partnership: ${active.partnership.runs} runs off ${active.partnership.balls} balls (RR ${active.partnership.runRate}).`
      : '';
    const bowl = active.currentBowler ? ` Bowling: ${active.currentBowler}.` : '';
    return {
      answer: `At the crease: ${batStr}.${part}${bowl}`,
      grounded: true,
      refused: false,
      citations: [`innings:${active.innings}:crease`, `lastSeq:${scorecard.lastSeq}`]
    };
  }

  // Explain the last over
  if (/\b(last over|previous over|explain the over|this over)\b/.test(q)) {
    const targetOver = active.completedOvers > 0 && active.currentOverBalls.length === 0
      ? active.completedOvers
      : active.currentOver;
    const overBalls = balls.filter((b) => b.innings === active.innings && b.over === targetOver);
    if (!overBalls.length) {
      return {
        answer: `No balls recorded for over ${targetOver} yet.`,
        grounded: true,
        refused: true,
        citations: [`innings:${active.innings}:over:${targetOver}`]
      };
    }
    const runs = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    const wkts = overBalls.filter((b) => b.isWicket).length;
    const seqStr = overBalls.map((b) => formatBallLabel(b)).join(' · ');
    return {
      answer: `Over ${targetOver} (${active.battingTeam}, bowler ${overBalls[0].bowler}): ${runs} run${runs === 1 ? '' : 's'} and ${wkts} wicket${wkts === 1 ? '' : 's'}. Deliveries: ${seqStr}.`,
      grounded: true,
      refused: false,
      citations: [`innings:${active.innings}:over:${targetOver}`, `lastSeq:${scorecard.lastSeq}`]
    };
  }

  // Top scorer
  if (/\b(top scorer|highest scorer|most runs|leading scorer|best batter|best batsman|orange cap)\b/.test(q)) {
    const sorted = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const top = sorted[0];
    if (!top) {
      return { answer: 'No batting figures are recorded yet.', grounded: true, refused: true, citations: [] };
    }
    return {
      answer: `The top scorer so far is ${top.name} with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`,
      grounded: true,
      refused: false,
      citations: [`batter:${top.name}`, `lastSeq:${scorecard.lastSeq}`]
    };
  }

  // Best bowler / most wickets
  if (/\b(top bowler|best bowler|most wickets|leading wicket|purple cap|wicket taker)\b/.test(q)) {
    const sorted = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
    const top = sorted[0];
    if (!top) {
      return { answer: 'No bowling figures are recorded yet.', grounded: true, refused: true, citations: [] };
    }
    return {
      answer: `The leading wicket-taker is ${top.name} with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs (Econ ${top.economy}).`,
      grounded: true,
      refused: false,
      citations: [`bowler:${top.name}`, `lastSeq:${scorecard.lastSeq}`]
    };
  }

  // Extras
  if (/\b(extra|extras|wide|wides|no.?ball|noball|bye|leg.?bye)\b/.test(q)) {
    const e = active.extras;
    return {
      answer: `${active.battingTeam} have ${e.total} extras in innings ${active.innings}: ${e.wides} wides, ${e.noballs} no-balls, ${e.byes} byes, and ${e.legbyes} leg-byes.`,
      grounded: true,
      refused: false,
      citations: [`innings:${active.innings}:extras`]
    };
  }

  // Wickets / fall of wickets
  if (/\b(fall of wicket|fow|who got out|wickets fallen|dismissed|outs)\b/.test(q)) {
    if (!active.fallOfWickets.length) {
      return {
        answer: `No wickets have fallen in innings ${active.innings} yet (${active.battingTeam} are ${active.runs}/${active.wickets} in ${active.overs} overs).`,
        grounded: true,
        refused: false,
        citations: [`innings:${active.innings}:fow`]
      };
    }
    const list = active.fallOfWickets
      .map((w) => `${w.wicket}-${w.runs} (${w.batter}, ${w.overs} ov, ${w.type} b ${w.bowler})`)
      .join('; ');
    return {
      answer: `Fall of wickets for ${active.battingTeam} (Innings ${active.innings}): ${list}.`,
      grounded: true,
      refused: false,
      citations: [`innings:${active.innings}:fow`]
    };
  }

  // Last ball / recent ball
  if (/\b(last ball|latest ball|previous ball|what just happened|recent)\b/.test(q)) {
    const last = balls[balls.length - 1];
    return {
      answer: `Last recorded delivery (seq #${last.seq}, ${last.over - 1}.${last.ballInOver}): ${last.bowler} to ${last.batter} — ${formatBallLabel(last)}${last.isWicket ? ` (${last.wicketType || 'wicket'})` : ` (${last.totalRuns} run${last.totalRuns === 1 ? '' : 's'})`}.`,
      grounded: true,
      refused: false,
      citations: [`seq:${last.seq}`]
    };
  }

  // Sixes / fours
  if (/\b(six|sixes|6s|four|fours|4s|boundar)\b/.test(q)) {
    const totalFours = active.battingCard.reduce((acc, b) => acc + b.fours, 0);
    const totalSixes = active.battingCard.reduce((acc, b) => acc + b.sixes, 0);
    return {
      answer: `In innings ${active.innings}, ${active.battingTeam} have hit ${totalFours} four${totalFours === 1 ? '' : 's'} and ${totalSixes} six${totalSixes === 1 ? '' : 'es'} (${totalFours + totalSixes} total boundaries).`,
      grounded: true,
      refused: false,
      citations: [`innings:${active.innings}:boundaries`]
    };
  }

  // Run rate / target / score
  if (/\b(score|runs|wickets|overs|run rate|rrr|crr|target|need|status|summary|how many|who is winning)\b/.test(q)) {
    const base = `${active.battingTeam} are ${active.runs}/${active.wickets} in ${active.overs} overs (run rate ${active.runRate}).`;
    let chase = '';
    if (scorecard.score.target !== null) {
      if (scorecard.score.runsNeeded !== null && scorecard.score.runsNeeded <= 0) {
        chase = ` Target ${scorecard.score.target} has been reached.`;
      } else if (scorecard.score.ballsRemaining === 0 || scorecard.score.requiredRunRate === null) {
        chase = ` Target was ${scorecard.score.target}; they finished ${scorecard.score.runsNeeded} runs short.`;
      } else {
        chase = ` Target is ${scorecard.score.target}; they need ${scorecard.score.runsNeeded} runs from ${scorecard.score.ballsRemaining} balls (RRR ${scorecard.score.requiredRunRate}).`;
      }
    }
    return {
      answer: base + chase,
      grounded: true,
      refused: false,
      citations: [`lastSeq:${scorecard.lastSeq}`]
    };
  }

  // Default: refuse gently rather than guess
  return {
    answer:
      "I can only answer questions backed by this match's stored data — try asking about the current score, run rate, top scorer, leading bowler, extras, fall of wickets, boundaries, or the last ball.",
    grounded: true,
    refused: true,
    citations: ['scope-guard']
  };
}

/**
 * Grounded Q&A ("Ask the match"). Never invents a number.
 */
export async function answerMatchQuestion(question, scorecard, balls) {
  const provider = getActiveLlmProvider();
  const det = deterministicMatchAnswer(question, scorecard, balls);

  // Always return immediate deterministic refusal for out-of-scope or empty matches
  if (det.refused && (balls.length === 0 || det.citations.includes('scope-guard'))) {
    return { ...det, source: 'grounded-guard' };
  }

  if (!provider) {
    return { ...det, source: 'grounded-engine' };
  }

  const snapshot = {
    match: scorecard.match.title,
    venue: scorecard.match.venue,
    status: scorecard.match.status,
    result: scorecard.match.result,
    currentInnings: scorecard.match.currentInnings,
    score: scorecard.score,
    innings1: {
      team: scorecard.innings[0].battingTeam,
      runs: scorecard.innings[0].runs,
      wickets: scorecard.innings[0].wickets,
      overs: scorecard.innings[0].overs,
      runRate: scorecard.innings[0].runRate,
      extras: scorecard.innings[0].extras,
      topScorer: scorecard.innings[0].topScorer,
      bestBowler: scorecard.innings[0].bestBowler,
      battingCard: scorecard.innings[0].battingCard,
      bowlingCard: scorecard.innings[0].bowlingCard
    },
    innings2: {
      team: scorecard.innings[1].battingTeam,
      runs: scorecard.innings[1].runs,
      wickets: scorecard.innings[1].wickets,
      overs: scorecard.innings[1].overs,
      runRate: scorecard.innings[1].runRate,
      extras: scorecard.innings[1].extras,
      topScorer: scorecard.innings[1].topScorer,
      bestBowler: scorecard.innings[1].bestBowler,
      battingCard: scorecard.innings[1].battingCard,
      bowlingCard: scorecard.innings[1].bowlingCard
    },
    lastBall: balls.length ? { seq: balls[balls.length - 1].seq, batter: balls[balls.length - 1].batter, bowler: balls[balls.length - 1].bowler, label: formatBallLabel(balls[balls.length - 1]) } : null
  };

  const llmAnswer = await callLlmText({
    system:
      'You are Krikbuzz Live Match Analyst. Answer strictly using the JSON match data provided. NEVER invent any number, player, or fact not in the JSON. If the JSON does not contain enough data to answer, refuse clearly in one sentence.',
    user: `Match Data:\n${JSON.stringify(snapshot)}\n\nQuestion: ${question}`,
    maxTokens: 140,
    timeoutMs: 4500
  });

  if (!llmAnswer) {
    return { ...det, source: 'grounded-engine' };
  }

  // Anti-hallucination gate: verify EVERY numeric value in LLM output exists in DB snapshot
  const allowedNumbers = buildAllowedNumbersSet(snapshot);
  const check = allNumbersGrounded(llmAnswer, allowedNumbers);
  if (!check.ok) {
    // Reject hallucinated LLM output and fall back to verified deterministic answer
    return { ...det, source: 'grounded-fallback-verified' };
  }

  return {
    answer: llmAnswer.trim(),
    grounded: true,
    refused: false,
    citations: [`lastSeq:${scorecard.lastSeq}`],
    source: provider
  };
}

/**
 * G2: Generate 3 factual highlights when an innings ends.
 */
export async function generateInningsSummary(inningsData, match) {
  const highlights = [];
  highlights.push(
    `${inningsData.battingTeam} posted ${inningsData.runs}/${inningsData.wickets} in ${inningsData.overs} overs at a run rate of ${inningsData.runRate}.`
  );
  if (inningsData.topScorer) {
    const t = inningsData.topScorer;
    highlights.push(
      `Top scorer: ${t.name} scored ${t.runs} off ${t.balls} balls (${t.fours} fours, ${t.sixes} sixes, SR ${t.strikeRate}).`
    );
  }
  if (inningsData.bestBowler) {
    const b = inningsData.bestBowler;
    highlights.push(
      `Best bowling: ${b.name} finished with ${b.wickets}/${b.runs} in ${b.overs} overs (Econ ${b.economy}).`
    );
  }
  while (highlights.length < 3) {
    highlights.push(`Total extras conceded: ${inningsData.extras.total} (${inningsData.extras.wides} wides, ${inningsData.extras.noballs} no-balls).`);
  }

  const scoreSummary = `${inningsData.battingTeam} ${inningsData.runs}/${inningsData.wickets} (${inningsData.overs} ov)`;

  return {
    innings: inningsData.innings,
    battingTeam: inningsData.battingTeam,
    scoreSummary,
    highlights: highlights.slice(0, 3),
    source: 'grounded-summary'
  };
}
