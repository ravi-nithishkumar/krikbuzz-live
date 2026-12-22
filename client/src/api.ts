import type {
  AskResponse,
  Ball,
  ChatMessage,
  LeaderboardEntry,
  Prediction,
  Scorecard,
  User
} from './types';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const CACHE_SCORECARD_KEY = 'krikbuzz_offline_scorecard_demo';

export function getStoredAuth(): { token: string | null; user: User | null } {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    return { token, user: rawUser ? JSON.parse(rawUser) : null };
  } catch {
    return { token: null, user: null };
  }
}

export function setStoredAuth(token: string, user: User) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearStoredAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function saveOfflineScorecard(scorecard: Scorecard) {
  try {
    localStorage.setItem(CACHE_SCORECARD_KEY, JSON.stringify({ scorecard, savedAt: Date.now() }));
  } catch {
    // ignore storage quota errors
  }
}

export function loadOfflineScorecard(): { scorecard: Scorecard; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(CACHE_SCORECARD_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const API_BASE = (import.meta.env.VITE_API_URL || '').trim().replace(/\/$/, '');
const EXPLICIT_WS_BASE = (import.meta.env.VITE_WS_URL || '').trim().replace(/\/$/, '');

function resolveWsBase(): string {
  if (EXPLICIT_WS_BASE) return EXPLICIT_WS_BASE;
  if (API_BASE) {
    return API_BASE.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}`;
}

export class ApiError extends Error {
  status?: number;
  contentType?: string;

  constructor(message: string, status?: number, contentType?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.contentType = contentType;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { token } = getStoredAuth();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const url = `${API_BASE}${path}`;
  const res = await fetch(url, { ...options, headers });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');

  if (!res.ok) {
    let errorMessage = `Request failed (${res.status} ${res.statusText || 'Error'})`;
    if (isJson) {
      const errData = (await res.json().catch(() => null)) as { error?: string } | null;
      if (errData?.error) errorMessage = errData.error;
    } else if (contentType.includes('text/html')) {
      errorMessage = `API returned HTML instead of JSON for ${path} (HTTP ${res.status}). Check that VITE_API_URL points to the deployed backend server.`;
    } else {
      const bodyText = (await res.text().catch(() => '')).trim();
      if (bodyText) {
        errorMessage = `${errorMessage}: ${bodyText.slice(0, 140)}`;
      }
    }
    throw new ApiError(errorMessage, res.status, contentType);
  }

  if (!isJson) {
    const snippet = (await res.text().catch(() => '')).trim().slice(0, 80);
    if (contentType.includes('text/html') || /^<!doctype|^<html/i.test(snippet)) {
      throw new ApiError(
        `Received HTML instead of JSON from ${url} (HTTP ${res.status}). Verify VITE_API_URL is set to your backend API URL and not the frontend domain.`,
        res.status,
        contentType || 'text/html'
      );
    }
    throw new ApiError(
      `Unexpected non-JSON response (${contentType || 'unknown content-type'}) from ${path}.`,
      res.status,
      contentType
    );
  }

  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(`Invalid JSON received from ${path}.`, res.status, contentType);
  }
}

export const api = {
  signup(body: { email: string; password: string; name: string }) {
    return request<{ token: string; user: User }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  login(body: { email: string; password: string }) {
    return request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getScorecard(matchId = 'demo') {
    return request<Scorecard>(`/api/matches/${matchId}`);
  },
  getBallsSince(matchId = 'demo', since = 0) {
    return request<{ balls: Ball[]; lastSeq: number }>(`/api/matches/${matchId}/balls?since=${since}`);
  },
  getPredictions(matchId = 'demo') {
    return request<{ predictions: Prediction[] }>(`/api/matches/${matchId}/predictions`);
  },
  submitPrediction(matchId: string, body: { innings: number; over: number; bucket: '0-5' | '6-10' | '11+' }) {
    return request<{ prediction: Prediction }>(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      body: JSON.stringify(body)
    });
  },
  getLeaderboard(matchId = 'demo') {
    return request<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${matchId}/leaderboard`);
  },
  getChat(matchId = 'demo') {
    return request<{ messages: ChatMessage[] }>(`/api/matches/${matchId}/chat`);
  },
  sendChat(matchId: string, text: string) {
    return request<{ message: ChatMessage }>(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text })
    });
  },
  deleteChat(matchId: string, msgId: string) {
    return request<{ deleted: boolean; msgId: string }>(`/api/matches/${matchId}/chat/${msgId}`, {
      method: 'DELETE'
    });
  },
  muteUser(matchId: string, userId: string, reason = 'Muted by moderator', durationSec = 300) {
    return request<{ mute: unknown }>(`/api/matches/${matchId}/chat/mute`, {
      method: 'POST',
      body: JSON.stringify({ userId, reason, durationSec })
    });
  },
  askMatch(matchId: string, question: string) {
    return request<AskResponse>(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question })
    });
  },
  simulate(matchId: string, payload: Record<string, unknown> = {}) {
    return request<{ simulated: number; ball: Ball; lastSeq: number }>(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }
};

export function formatBallBadge(ball: Ball): { label: string; cls: string } {
  if (ball.isWicket) {
    return {
      label: 'W',
      cls: 'bg-red-500/20 text-red-300 ring-1 ring-red-500/50 font-bold'
    };
  }
  if (ball.runsBat === 6) {
    return {
      label: '6',
      cls: 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/60 font-bold'
    };
  }
  if (ball.runsBat === 4) {
    return {
      label: '4',
      cls: 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50 font-bold'
    };
  }
  if (ball.extraType === 'wide') {
    return {
      label: `${ball.totalRuns}Wd`,
      cls: 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/40 text-[10px]'
    };
  }
  if (ball.extraType === 'noball') {
    return {
      label: `${ball.totalRuns}Nb`,
      cls: 'bg-purple-500/15 text-purple-300 ring-1 ring-purple-400/40 text-[10px]'
    };
  }
  if (ball.totalRuns === 0) {
    return {
      label: '0',
      cls: 'bg-slate-800/90 text-slate-400 ring-1 ring-white/10'
    };
  }
  return {
    label: String(ball.totalRuns),
    cls: 'bg-slate-700/70 text-slate-100 ring-1 ring-white/15'
  };
}

export function getWsUrl(matchId: string, since: number | null) {
  const qs = new URLSearchParams({ matchId });
  if (since !== null && since >= 0) qs.set('since', String(since));
  return `${resolveWsBase()}/ws?${qs.toString()}`;
}
