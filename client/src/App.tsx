import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Radio,
  ListOrdered,
  Target,
  MessageSquare,
  Sparkles,
  LogIn,
  LogOut,
  Wifi,
  WifiOff,
  RefreshCw,
  ClipboardList,
  User as UserIcon,
  TrendingUp,
  Eye
} from 'lucide-react';
import {
  api,
  clearStoredAuth,
  formatBallBadge,
  getStoredAuth,
  getWsUrl,
  loadOfflineScorecard,
  saveOfflineScorecard
} from './api';
import type { Ball, ChatMessage, InningsSummary, LeaderboardEntry, MatchInsights, Prediction, Scorecard, User } from './types';
import { AuthModal } from './components/AuthModal';
import { ScoreboardHero } from './components/ScoreboardHero';
import { ScorecardPanel } from './components/ScorecardPanel';
import { PredictPanel } from './components/PredictPanel';
import { ChatPanel } from './components/ChatPanel';
import { AskMatchPanel } from './components/AskMatchPanel';
import { ProfilePanel } from './components/ProfilePanel';

type TabKey = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask' | 'profile';
type WsStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

const MATCH_ID = 'demo';

const TABS: Array<{ key: TabKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'live', label: 'Live', icon: Radio },
  { key: 'scorecard', label: 'Scorecard', icon: ClipboardList },
  { key: 'predict', label: 'Predict', icon: Target },
  { key: 'chat', label: 'Chat', icon: MessageSquare },
  { key: 'ask', label: 'Ask AI', icon: Sparkles },
  { key: 'profile', label: 'Profile', icon: UserIcon }
];

export default function App() {
  const [tab, setTab] = useState<TabKey>('live');
  const [user, setUser] = useState<User | null>(() => getStoredAuth().user);
  const [authOpen, setAuthOpen] = useState(false);

  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [insights, setInsights] = useState<MatchInsights | null>(null);
  const [onlineCount, setOnlineCount] = useState<number>(0);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [latestCommentary, setLatestCommentary] = useState<string | null>(null);

  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [replayedCount, setReplayedCount] = useState<number>(0);
  const [offlineCachedAt, setOfflineCachedAt] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [alertsEnabled, setAlertsEnabled] = useState(false);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef<number>(0);
  const alertsRef = useRef(alertsEnabled);
  alertsRef.current = alertsEnabled;

  const refreshScorecard = useCallback(async () => {
    try {
      const sc = await api.getScorecard(MATCH_ID);
      setScorecard(sc);
      if (sc.insights) setInsights(sc.insights);
      if (typeof sc.onlineCount === 'number') setOnlineCount(sc.onlineCount);
      setSummaries(sc.summaries || []);
      setOfflineCachedAt(null);
      saveOfflineScorecard(sc);
      if (sc.lastSeq > lastSeqRef.current) {
        lastSeqRef.current = sc.lastSeq;
      }
      setLoadError(null);
    } catch (err) {
      const cached = loadOfflineScorecard();
      if (cached) {
        setScorecard(cached.scorecard);
        setSummaries(cached.scorecard.summaries || []);
        setOfflineCachedAt(cached.savedAt);
        setLoadError(null);
      } else {
        setLoadError(
          err instanceof Error && err.message
            ? err.message
            : 'Could not reach Krikbuzz Live server. Please retry.'
        );
      }
    }
  }, []);

  const refreshUserPredictions = useCallback(async () => {
    if (!getStoredAuth().token) {
      setPredictions([]);
      return;
    }
    try {
      const res = await api.getPredictions(MATCH_ID);
      setPredictions(res.predictions);
    } catch {
      // ignore if unauthorized
    }
  }, []);

  // Initial HTTP bootstrap
  useEffect(() => {
    let active = true;
    (async () => {
      await refreshScorecard();
      if (!active) return;
      try {
        const [ballsRes, lbRes, chatRes] = await Promise.all([
          api.getBallsSince(MATCH_ID, 0),
          api.getLeaderboard(MATCH_ID),
          api.getChat(MATCH_ID)
        ]);
        if (!active) return;
        setBalls([...ballsRes.balls].reverse());
        const lastWithComm = [...ballsRes.balls].reverse().find((b) => b.commentary);
        if (lastWithComm?.commentary) setLatestCommentary(lastWithComm.commentary);
        lastSeqRef.current = ballsRes.lastSeq;
        setLeaderboard(lbRes.leaderboard);
        setChatMessages(chatRes.messages);
      } catch {
        // Offline mode fallback already handled in refreshScorecard
      }
      await refreshUserPredictions();
    })();
    return () => {
      active = false;
    };
  }, [refreshScorecard, refreshUserPredictions]);

  // WebSocket connection with ordered reconnect replay (?matchId=demo&since=<lastSeq>)
  useEffect(() => {
    let unmounted = false;

    function connect() {
      if (unmounted) return;
      const since = lastSeqRef.current > 0 ? lastSeqRef.current : 0;
      const url = getWsUrl(MATCH_ID, since);
      setWsStatus(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');

      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        reconnectAttemptRef.current = 0;
        setWsStatus('live');
      };

      ws.onmessage = (event) => {
        if (unmounted) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'connected') {
          const count = Number(msg.replayed || 0);
          if (typeof msg.onlineCount === 'number') setOnlineCount(msg.onlineCount);
          if (count > 0) {
            setReplayedCount(count);
            window.setTimeout(() => setReplayedCount(0), 4000);
          }
          return;
        }

        if (msg.type === 'presence') {
          if (typeof msg.onlineCount === 'number') setOnlineCount(msg.onlineCount);
          return;
        }

        if (msg.type === 'insights') {
          setInsights(msg.insights as MatchInsights);
          return;
        }

        if (msg.type === 'ball') {
          const incoming = msg as unknown as Ball;
          if (incoming.seq > lastSeqRef.current) {
            lastSeqRef.current = incoming.seq;
          }
          setBalls((prev) => {
            if (prev.some((b) => b.seq === incoming.seq)) return prev;
            return [incoming, ...prev].slice(0, 120);
          });
          if (incoming.commentary) {
            setLatestCommentary(incoming.commentary);
          }
          // Bonus: browser push notification for wickets
          if (
            incoming.isWicket &&
            alertsRef.current &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            new Notification('WICKET! · Krikbuzz Live', {
              body: `${incoming.dismissedBatter || incoming.batter} is ${incoming.wicketType || 'out'} off ${incoming.bowler}!`,
              icon: '/icon.svg'
            });
          }
          refreshScorecard();
          return;
        }

        if (msg.type === 'ball_commentary') {
          const seq = Number(msg.seq);
          const comm = String(msg.commentary || '');
          const src = String(msg.commentarySource || 'grounded');
          if (!comm) return;
          setLatestCommentary(comm);
          setBalls((prev) =>
            prev.map((b) => (b.seq === seq ? { ...b, commentary: comm, commentarySource: src } : b))
          );
          return;
        }

        if (msg.type === 'chat') {
          const m = msg.message as ChatMessage;
          setChatMessages((prev) => {
            if (prev.some((x) => x.id === m.id)) return prev;
            return [...prev.slice(-119), m];
          });
          return;
        }

        if (msg.type === 'chat_deleted') {
          const msgId = String(msg.msgId || '');
          if (msgId) {
            setChatMessages((prev) => prev.filter((x) => x.id !== msgId));
          }
          return;
        }

        if (msg.type === 'leaderboard') {
          setLeaderboard((msg.leaderboard as LeaderboardEntry[]) || []);
          refreshUserPredictions();
          return;
        }

        if (msg.type === 'innings_summary') {
          const s = msg.summary as InningsSummary;
          setSummaries((prev) => {
            const others = prev.filter((x) => x.innings !== s.innings);
            return [...others, s].sort((a, b) => a.innings - b.innings);
          });
          return;
        }

        if (msg.type === 'match_reset') {
          lastSeqRef.current = 0;
          setBalls([]);
          setSummaries([]);
          setLatestCommentary('New match cycle started! Waiting for the first ball...');
          refreshScorecard();
          refreshUserPredictions();
          return;
        }

        if (msg.type === 'innings_break' || msg.type === 'match_completed') {
          refreshScorecard();
          refreshUserPredictions();
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setWsStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = Math.min(8000, 1000 * Math.pow(1.6, reconnectAttemptRef.current));
        reconnectAttemptRef.current += 1;
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();
    const onOffline = () => setWsStatus('offline');
    const onOnline = () => {
      if (wsRef.current?.readyState !== WebSocket.OPEN) connect();
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);

    return () => {
      unmounted = true;
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [refreshScorecard, refreshUserPredictions]);

  async function toggleWicketAlerts() {
    if (!('Notification' in window)) return;
    if (alertsEnabled) {
      setAlertsEnabled(false);
      return;
    }
    const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setAlertsEnabled(perm === 'granted');
  }

  function handleLogout() {
    clearStoredAuth();
    setUser(null);
    setPredictions([]);
  }

  async function handleSubmitPrediction(innings: number, over: number, bucket: '0-5' | '6-10' | '11+') {
    await api.submitPrediction(MATCH_ID, { innings, over, bucket });
    await refreshUserPredictions();
  }

  async function handleSendChat(text: string) {
    await api.sendChat(MATCH_ID, text);
  }

  async function handleDeleteChat(msgId: string) {
    await api.deleteChat(MATCH_ID, msgId);
  }

  async function handleMuteUser(userId: string) {
    await api.muteUser(MATCH_ID, userId, 'Muted by moderator', 300);
  }

  async function handleSimulate(payload: Record<string, unknown>) {
    setSimBusy(true);
    try {
      await api.simulate(MATCH_ID, payload);
    } catch {
      // handled cleanly by UI
    } finally {
      setSimBusy(false);
    }
  }

  function handleTabKeyDown(e: React.KeyboardEvent, idx: number) {
    if (e.key === 'ArrowRight') {
      setTab(TABS[(idx + 1) % TABS.length].key);
    } else if (e.key === 'ArrowLeft') {
      setTab(TABS[(idx - 1 + TABS.length) % TABS.length].key);
    }
  }

  return (
    <div className="min-h-screen bg-surface-0 text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-surface-0/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="" className="h-8 w-8 rounded-lg" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-extrabold tracking-tight text-white sm:text-base">
                  Krikbuzz <span className="text-emerald-400">Live</span>
                </h1>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    wsStatus === 'live'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : wsStatus === 'reconnecting'
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'bg-red-500/15 text-red-300'
                  }`}
                >
                  {wsStatus === 'live' ? (
                    <Wifi className="h-3 w-3" />
                  ) : wsStatus === 'offline' ? (
                    <WifiOff className="h-3 w-3" />
                  ) : (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  )}
                  <span className="capitalize">{wsStatus}</span>
                </span>
              </div>
              <p className="hidden text-[11px] text-slate-400 sm:block">
                Real-time match centre · India vs Australia
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleWicketAlerts}
              title={alertsEnabled ? 'Wicket alerts ON' : 'Enable wicket push notifications'}
              aria-label={alertsEnabled ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border transition ${
                alertsEnabled
                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
                  : 'border-white/10 bg-surface-1 text-slate-400 hover:text-white'
              }`}
            >
              {alertsEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
            </button>

            {user ? (
              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-surface-1 py-1 pl-2.5 pr-1">
                <div className="text-right">
                  <div className="max-w-[90px] truncate text-xs font-semibold text-white">
                    {user.name}
                  </div>
                  <div className="text-[10px] uppercase tracking-wider text-emerald-400">
                    {user.role}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Log out"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span
                  aria-label="Guest Mode active"
                  className="hidden items-center gap-1 rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300 sm:inline-flex"
                >
                  <Eye className="h-3 w-3" /> Guest Mode
                </span>
                <button
                  type="button"
                  onClick={() => setAuthOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                >
                  <LogIn className="h-3.5 w-3.5" /> Sign in
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-4xl space-y-4 px-4 pb-16 pt-4">
        {!user && (
          <div
            role="status"
            aria-label="Guest Mode indicator"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-xs text-sky-100"
          >
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-300">
                <Eye className="h-3 w-3" /> Guest Mode
              </span>
              <span className="text-slate-300">
                Browsing live match publicly. Sign in to predict or chat.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="shrink-0 font-semibold text-emerald-300 transition hover:text-emerald-200 hover:underline"
            >
              Sign in →
            </button>
          </div>
        )}

        {replayedCount > 0 && (
          <div
            role="status"
            className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
          >
            <ListOrdered className="h-4 w-4" />
            Caught up! Replayed {replayedCount} missed ball{replayedCount === 1 ? '' : 's'} in order.
          </div>
        )}

        {loadError && !scorecard && (
          <div
            role="alert"
            className="flex flex-col items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center text-sm text-red-200"
          >
            <p className="max-w-xl leading-relaxed">{loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoadError(null);
                refreshScorecard();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-400/40 bg-red-500/20 px-4 py-1.5 text-xs font-semibold text-red-100 transition hover:bg-red-500/30"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Retry
            </button>
          </div>
        )}

        {!scorecard && !loadError && (
          <div className="h-48 animate-pulse rounded-2xl border border-white/10 bg-surface-1" />
        )}

        {scorecard && (
          <>
            <ScoreboardHero
              scorecard={scorecard}
              insights={insights}
              onlineCount={onlineCount}
              latestCommentary={latestCommentary}
              lastBall={balls[0] || null}
              user={user}
              simBusy={simBusy}
              onSimulate={handleSimulate}
            />

            {/* Pill Navigation Tabs */}
            <div
              role="tablist"
              aria-label="Match centre sections"
              className="grid grid-cols-6 gap-1 rounded-2xl border border-white/10 bg-surface-1 p-1"
            >
              {TABS.map(({ key, label, icon: Icon }, idx) => {
                const active = tab === key;
                return (
                  <button
                    key={key}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setTab(key)}
                    onKeyDown={(e) => handleTabKeyDown(e, idx)}
                    className={`flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-[11px] font-semibold transition sm:flex-row sm:gap-1.5 sm:text-xs ${
                      active
                        ? 'bg-emerald-500 text-slate-950 shadow-sm'
                        : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {/* Active Tab Content */}
            <div role="tabpanel">
              {tab === 'live' && (
                <div className="space-y-3">
                  {/* Live Match Insights (transparent baseline model) */}
                  {(insights || scorecard.insights) && (
                    <div className="rounded-2xl border border-sky-500/20 bg-surface-1 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-sky-300">
                          <TrendingUp className="h-3.5 w-3.5" /> Match Insights
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {(insights || scorecard.insights)?.model}
                        </span>
                      </div>
                      <ul className="mt-2 space-y-1 text-xs text-slate-300">
                        {(insights || scorecard.insights)?.insights.map((line, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                            <span>{line}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* G2 Innings Summaries */}
                  {summaries.map((sum) => (
                    <div
                      key={sum.id}
                      className="rounded-2xl border border-amber-500/30 bg-gradient-to-br from-amber-500/10 via-surface-1 to-surface-1 p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-amber-300">
                          <Sparkles className="h-3.5 w-3.5" /> Innings {sum.innings} Summary
                        </span>
                        <span className="font-mono text-xs font-bold text-white">
                          {sum.scoreSummary}
                        </span>
                      </div>
                      <ul className="mt-2.5 space-y-1.5 text-xs text-slate-200">
                        {sum.highlights.map((h, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}

                  {/* Ball-by-ball feed */}
                  <div className="overflow-hidden rounded-2xl border border-white/10 bg-surface-1">
                    <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
                      <h2 className="text-sm font-bold text-white">Ball-by-Ball Commentary</h2>
                      <span className="font-mono text-[11px] text-slate-400">
                        {balls.length} deliveries
                      </span>
                    </div>

                    {balls.length === 0 ? (
                      <div className="p-8 text-center text-xs text-slate-500">
                        Waiting for the next delivery...
                      </div>
                    ) : (
                      <ul className="divide-y divide-white/5">
                        {balls.map((ball) => {
                          const badge = formatBallBadge(ball);
                          return (
                            <li
                              key={ball.seq}
                              className={`flex items-start gap-3 px-4 py-3 transition ${
                                ball.isWicket ? 'bg-red-500/[0.06]' : 'hover:bg-white/[0.02]'
                              }`}
                            >
                              <div className="flex w-11 shrink-0 flex-col items-center gap-1 pt-0.5">
                                <span
                                  className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 font-mono text-xs tabular-nums ${badge.cls}`}
                                >
                                  {badge.label}
                                </span>
                                <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                                  {ball.over - 1}.{ball.ballInOver}
                                </span>
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-semibold text-white">
                                    {ball.bowler} <span className="font-normal text-slate-500">to</span>{' '}
                                    {ball.batter}
                                  </span>
                                  <span className="font-mono text-[10px] text-slate-500">
                                    #{ball.seq}
                                  </span>
                                </div>
                                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                                  {ball.commentary || 'Generating grounded AI commentary...'}
                                </p>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              )}

              {tab === 'scorecard' && (
                <ScorecardPanel scorecard={scorecard} offlineCachedAt={offlineCachedAt} />
              )}

              {tab === 'predict' && (
                <PredictPanel
                  scorecard={scorecard}
                  user={user}
                  predictions={predictions}
                  leaderboard={leaderboard}
                  onSubmitPrediction={handleSubmitPrediction}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              )}

              {tab === 'chat' && (
                <ChatPanel
                  messages={chatMessages}
                  onlineCount={onlineCount}
                  user={user}
                  onSendMessage={handleSendChat}
                  onDeleteMessage={handleDeleteChat}
                  onMuteUser={handleMuteUser}
                  onOpenAuth={() => setAuthOpen(true)}
                />
              )}

              {tab === 'ask' && <AskMatchPanel matchId={MATCH_ID} />}

              {tab === 'profile' && (
                <ProfilePanel
                  user={user}
                  predictions={predictions}
                  leaderboard={leaderboard}
                  onOpenAuth={() => setAuthOpen(true)}
                  onLogout={handleLogout}
                />
              )}
            </div>
          </>
        )}
      </main>

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={(u) => {
          setUser(u);
          refreshUserPredictions();
        }}
      />
    </div>
  );
}
