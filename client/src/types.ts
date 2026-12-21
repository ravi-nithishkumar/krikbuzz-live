export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'moderator' | 'admin';
  createdAt?: number;
}

export interface Ball {
  id?: number;
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  runsBat: number;
  runsExtra: number;
  totalRuns: number;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  batter: string;
  bowler: string;
  commentary: string | null;
  commentarySource: string | null;
  timestamp: number;
}

export interface BatterStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  dismissal: string;
  strikeRate: number;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  dots: number;
  economy: number;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  overs: string;
  batter: string;
  type: string;
  bowler: string;
  seq: number;
}

export interface InningsSummary {
  id: string;
  matchId: string;
  innings: number;
  battingTeam: string;
  scoreSummary: string;
  highlights: string[];
  source: string;
  createdAt: number;
}

export interface Partnership {
  runs: number;
  balls: number;
  batters: string[];
  runRate: number;
}

export interface MatchInsights {
  model: string;
  battingTeam: string;
  bowlingTeam: string;
  winProbability: Record<string, number>;
  projectedScore: number;
  currentRunRate: number;
  requiredRunRate: number | null;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  wicketsInHand: number;
  partnership: Partnership;
  insights: string[];
  lastSeq: number;
}

export interface InningsStats {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    wides: number;
    noballs: number;
    byes: number;
    legbyes: number;
    total: number;
  };
  battingCard: BatterStat[];
  bowlingCard: BowlerStat[];
  topScorer: BatterStat | null;
  bestBowler: BowlerStat | null;
  fallOfWickets: FallOfWicket[];
  completedOvers: number;
  currentOver: number;
  currentOverBalls: Ball[];
  overRuns: Record<string, number>;
  activeBatters: BatterStat[];
  partnership?: Partnership;
  currentBowler: string | null;
  totalBallsRecorded: number;
}

export interface ScoreInfo {
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  requiredRunRate: number | null;
}

export interface MatchInfo {
  id: string;
  title: string;
  teamA: string;
  teamAShort: string;
  teamB: string;
  teamBShort: string;
  venue: string;
  format: string;
  totalOvers: number;
  status: 'live' | 'completed';
  toss: string;
  currentInnings: number;
  battingTeam: string;
  bowlingTeam: string;
  result: string | null;
  cycle: number;
}

export interface Scorecard {
  match: MatchInfo;
  lastSeq: number;
  score: ScoreInfo;
  nextPredictableOver: number | null;
  innings: [InningsStats, InningsStats];
  activeInnings: InningsStats;
  recentBalls: Ball[];
  summaries: InningsSummary[];
  insights?: MatchInsights;
  onlineCount?: number;
}

export interface Prediction {
  id: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: '0-5' | '6-10' | '11+';
  actualRuns?: number | null;
  actualBucket?: string | null;
  points?: number | null;
  status: 'pending' | 'scored';
  createdAt: number;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  points: number;
  scoredCount: number;
  exactHits: number;
  closeHits: number;
  totalPredictions: number;
  accuracyPct?: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: 'fan' | 'moderator' | 'admin';
  text: string;
  createdAt: number;
}

export interface AskResponse {
  answer: string;
  grounded: boolean;
  refused?: boolean;
  citations?: string[];
  source?: string;
}
