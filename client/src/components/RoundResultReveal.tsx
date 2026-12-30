import React, { useEffect, useMemo, useState } from 'react';
import { PersonalState, PublicPlayer, PublicRoomState } from '../../../shared/types';
import { SoundCue } from '../hooks/useSound';
import { SpeakOptions } from '../hooks/useVoiceGM';
import { formatMs } from '../utils/format';

interface RoundResultRevealProps {
  roomState: PublicRoomState;
  personal?: PersonalState | null;
  variant: 'mobile' | 'board';
  onPlaySound: (cue: SoundCue) => void;
  onSpeak?: (text: string, opts?: SpeakOptions) => Promise<void> | void;
}

interface RankedPlayer {
  player: PublicPlayer;
  prevBadges: number;
  currentBadges: number;
  prevRank: number;
  currentRank: number;
  /** Positive means moved UP (e.g. #3 -> #1 = +2), negative means moved DOWN */
  rankDelta: number;
  isRoundWinner: boolean;
}

const GOLD_PARTICLES = Array.from({ length: 18 }, (_, i) => ({
  id: i,
  left: `${6 + ((i * 53) % 88)}%`,
  delay: `${(i % 6) * 0.14}s`,
  duration: `${1.8 + (i % 4) * 0.35}s`,
  size: i % 3 === 0 ? 8 : i % 2 === 0 ? 6 : 4,
  drift: `${(i % 2 === 0 ? 1 : -1) * (12 + (i % 5) * 6)}px`,
}));

function computeRankMap(entries: Array<{ id: string; badges: number }>): Map<string, number> {
  const sorted = [...entries].sort((a, b) => b.badges - a.badges);
  const rankMap = new Map<string, number>();
  let currentRank = 1;
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i].badges < sorted[i - 1].badges) {
      currentRank = i + 1;
    }
    rankMap.set(sorted[i].id, currentRank);
  }
  return rankMap;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const RoundResultReveal: React.FC<RoundResultRevealProps> = ({
  roomState,
  personal,
  variant,
  onPlaySound,
  onSpeak,
}) => {
  const result = roomState.lastRoundResult;
  const [stage, setStage] = useState<'ANNOUNCING' | 'SUSPENSE' | 'WINNER' | 'STANDINGS'>('ANNOUNCING');
  const [scoreCountedUp, setScoreCountedUp] = useState(false);
  const [rouletteIdx, setRouletteIdx] = useState(0);

  const isBoard = variant === 'board';
  const precision = roomState.config.tiePrecisionMs;
  const didIWin = Boolean(
    result?.outcome === 'WINNER' && personal?.playerId && result.winnerId === personal.playerId
  );

  const roundBadges = result?.badgeValue ?? 1;

  const rankedPlayers = useMemo<RankedPlayer[]>(() => {
    const winnerId = result?.outcome === 'WINNER' ? result.winnerId : null;
    const prevEntries = roomState.players.map((p) => ({
      id: p.id,
      badges: p.id === winnerId ? Math.max(0, p.badges - roundBadges) : p.badges,
    }));
    const currEntries = roomState.players.map((p) => ({
      id: p.id,
      badges: p.badges,
    }));

    const prevRanks = computeRankMap(prevEntries);
    const currRanks = computeRankMap(currEntries);

    return [...roomState.players]
      .map((p) => {
        const isRoundWinner = p.id === winnerId;
        const prevBadges = isRoundWinner ? Math.max(0, p.badges - roundBadges) : p.badges;
        const prevRank = prevRanks.get(p.id) ?? 1;
        const currentRank = currRanks.get(p.id) ?? 1;
        return {
          player: p,
          prevBadges,
          currentBadges: p.badges,
          prevRank,
          currentRank,
          rankDelta: prevRank - currentRank,
          isRoundWinner,
        };
      })
      .sort((a, b) => {
        if (a.currentRank !== b.currentRank) return a.currentRank - b.currentRank;
        if (a.isRoundWinner !== b.isRoundWinner) return a.isRoundWinner ? -1 : 1;
        return a.player.name.localeCompare(b.player.name, 'ja');
      });
  }, [roomState.players, result?.outcome, result?.winnerId, roundBadges]);

  const winnerRow = useMemo(
    () => rankedPlayers.find((r) => r.isRoundWinner) ?? null,
    [rankedPlayers]
  );

  // Rapidly cycle player names during SUSPENSE stage for heart-pounding tension
  useEffect(() => {
    if (stage !== 'SUSPENSE' || roomState.players.length === 0) return;
    const interval = setInterval(() => {
      setRouletteIdx((prev) => (prev + 1) % roomState.players.length);
    }, 115);
    return () => clearInterval(interval);
  }, [stage, roomState.players.length]);

  // Choreography timeline per round — FINISH -> 2.8s Heartbeat Suspense -> 勝者 ◯◯ -> Standings
  useEffect(() => {
    if (!result) return;
    let cancelled = false;

    const runSequence = async () => {
      // Stage 0: FINISH
      setStage('ANNOUNCING');
      setScoreCountedUp(false);
      onPlaySound('reveal_suspense');

      await Promise.all([
        waitMs(1150),
        Promise.resolve(onSpeak?.('Finish.', { clip: 'finish', lang: 'en-US', maxWaitMs: 2200 })),
      ]);
      if (cancelled) return;

      // Stage 0.5: Heart-pounding suspense buildup (~2.8s) for WINNER/TIE (skip when nobody bid)
      if (result.outcome !== 'NO_BID') {
        setStage('SUSPENSE');
        onPlaySound('reveal_drumroll');
        await waitMs(2850);
        if (cancelled) return;
      }

      // Stage 1: Winner Reveal (勝者 ◯◯)
      setStage('WINNER');
      onPlaySound(result.outcome === 'WINNER' ? 'round_end_winner' : 'round_end_nobid');
      if (result.outcome === 'WINNER' && personal?.playerId && result.winnerId === personal.playerId) {
        navigator.vibrate?.([35, 50, 90]);
      }

      const speakWinnerSequence = async () => {
        if (result.outcome === 'WINNER' && result.winnerName) {
          const isAsciiName = /^[\x20-\x7E]+$/.test(result.winnerName);
          await Promise.resolve(
            onSpeak?.('Winner.', {
              clip: 'winner',
              lang: 'en-US',
              maxWaitMs: 2000,
            })
          );
          if (cancelled) return;
          await waitMs(500);
          if (cancelled) return;
          await Promise.resolve(
            onSpeak?.(result.winnerName, {
              lang: isAsciiName ? 'en-US' : 'ja-JP',
              interrupt: false,
              pitch: isAsciiName ? undefined : 0.62,
              maxWaitMs: 2200,
            })
          );
        } else if (result.outcome === 'TIE') {
          await Promise.resolve(
            onSpeak?.('A tie. No victory badge awarded.', {
              clip: 'tie',
              lang: 'en-US',
              maxWaitMs: 3600,
            })
          );
        } else {
          await Promise.resolve(
            onSpeak?.('No bids.', {
              clip: 'no_bids',
              lang: 'en-US',
              maxWaitMs: 2200,
            })
          );
        }
      };

      const winnerSpeechPromise = speakWinnerSequence();

      if (result.outcome === 'WINNER') {
        await waitMs(1000);
        if (cancelled) return;
        setScoreCountedUp(true);
        onPlaySound('score_up');
      }

      await Promise.all([waitMs(result.outcome === 'WINNER' ? 1700 : 1500), winnerSpeechPromise]);
      if (cancelled) return;

      await waitMs(500);
      if (cancelled) return;

      setScoreCountedUp(true);
      setStage('STANDINGS');
    };

    runSequence();

    return () => {
      cancelled = true;
    };
    // Trigger once per round result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result?.round]);

  if (!result) return null;

  const skipReveal = () => {
    if (stage !== 'STANDINGS') {
      setScoreCountedUp(true);
      setStage('STANDINGS');
    }
  };

  const rouletteName = roomState.players[rouletteIdx]?.name ?? '???';

  return (
    <div
      className={`reveal-container ${isBoard ? 'reveal-container--board' : ''}`}
      onClick={stage !== 'STANDINGS' ? skipReveal : undefined}
    >
      {/* STAGE 0: Dramatic FINISH */}
      {stage === 'ANNOUNCING' && (
        <div className="reveal-stage reveal-fade-up">
          <span className="hero-eyebrow">ROUND {result.round}</span>
          <div className={`reveal-finish-word ${isBoard ? 'reveal-finish-word--board' : ''}`}>
            FINISH
          </div>
          <div className="reveal-sweep-track">
            <div className="reveal-sweep-bar" />
          </div>
        </div>
      )}

      {/* STAGE 0.5: Heart-Pounding Suspense Buildup */}
      {stage === 'SUSPENSE' && (
        <div className="reveal-stage suspense-stage reveal-fade-up">
          <span className="hero-eyebrow">ROUND {result.round} // JUDGING</span>
          <div className={`suspense-ring ${isBoard ? 'suspense-ring--board' : ''}`}>
            <div className="suspense-ring-pulse" aria-hidden="true" />
            <span className="suspense-label">勝者は…</span>
            <div className={`suspense-roulette-name ${isBoard ? 'suspense-roulette-name--board' : ''}`}>
              {rouletteName}
            </div>
          </div>
          <div className="suspense-tension-track">
            <div className="suspense-tension-fill" />
          </div>
        </div>
      )}

      {/* STAGE 1: Luxurious Winner Celebration (勝者 ◯◯) + Gold Foil Shower + Score +1 Count-Up */}
      {stage === 'WINNER' && (
        <div
          className={`reveal-stage reveal-winner-impact ${
            result.outcome === 'WINNER' ? 'reveal-celebration-stage' : ''
          }`}
        >
          {result.outcome === 'WINNER' && winnerRow ? (
            <>
              <div className="celebration-halo" aria-hidden="true" />
              <div className="celebration-particles" aria-hidden="true">
                {GOLD_PARTICLES.map((pt) => (
                  <span
                    key={pt.id}
                    className="gold-shard"
                    style={
                      {
                        left: pt.left,
                        width: pt.size,
                        height: pt.size,
                        animationDelay: pt.delay,
                        animationDuration: pt.duration,
                        '--shard-drift': pt.drift,
                      } as React.CSSProperties
                    }
                  />
                ))}
              </div>

              <div className="celebration-crest" aria-hidden="true">
                <svg viewBox="0 0 64 42" width={isBoard ? 96 : 48} height={isBoard ? 64 : 32}>
                  <path
                    d="M6 34 L12 12 L24 22 L32 6 L40 22 L52 12 L58 34 Z"
                    fill="url(#crownGold)"
                    stroke="#f6dfad"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                  <rect x="8" y="36" width="48" height="4" rx="2" fill="#e4c58e" />
                  <circle cx="32" cy="5" r="2.6" fill="#fff0c8" />
                  <circle cx="12" cy="11" r="2" fill="#f6dfad" />
                  <circle cx="52" cy="11" r="2" fill="#f6dfad" />
                  <defs>
                    <linearGradient id="crownGold" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#f8e3b2" />
                      <stop offset="55%" stopColor="#cfa45c" />
                      <stop offset="100%" stopColor="#8b662b" />
                    </linearGradient>
                  </defs>
                </svg>
              </div>

              {didIWin && <span className="celebration-you-won">★ 落札成功 ★</span>}

              <span className={`reveal-winner-eyebrow ${isBoard ? 'reveal-winner-eyebrow--board' : ''}`}>
                勝者
              </span>
              <div
                className={`reveal-winner-name reveal-winner-name--gold ${
                  isBoard ? 'reveal-winner-name--board' : ''
                }`}
              >
                {result.winnerName}
              </div>

              <div className="ornament-divider" style={{ maxWidth: isBoard ? 420 : 240 }} aria-hidden="true">
                ◆
              </div>

              {result.winningBidMs !== null && (
                <div className={`mono reveal-winning-time ${isBoard ? 'reveal-winning-time--board' : ''}`}>
                  落札時間 {formatMs(result.winningBidMs, precision)}
                </div>
              )}

              <div
                className={[
                  'reveal-score-box',
                  isBoard ? 'reveal-score-box--board' : '',
                  scoreCountedUp ? 'reveal-score-box--pop' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <span className="reveal-score-label">VICTORY BADGES</span>
                <div className="reveal-score-counter">
                  <span className="mono reveal-score-num">
                    {scoreCountedUp ? winnerRow.currentBadges : winnerRow.prevBadges}
                  </span>
                  {scoreCountedUp && <span className="reveal-plus-one">+{roundBadges}</span>}
                </div>
              </div>
            </>
          ) : result.outcome === 'TIE' ? (
            <>
              <span className="hero-eyebrow">NO BADGE AWARDED</span>
              <div
                className={`reveal-winner-name ${isBoard ? 'reveal-winner-name--board' : ''}`}
                style={{ color: 'var(--ink-primary)' }}
              >
                同点流札（{result.tiedCount}名）
              </div>
              {result.winningBidMs !== null && (
                <div className={`mono reveal-winning-time ${isBoard ? 'reveal-winning-time--board' : ''}`}>
                  {formatMs(result.winningBidMs, precision)}
                </div>
              )}
              <p className="field-hint">バッジ獲得者なし（入札時間は消費されます）</p>
            </>
          ) : (
            <>
              <span className="hero-eyebrow">NO BIDS</span>
              <div
                className={`reveal-winner-name ${isBoard ? 'reveal-winner-name--board' : ''}`}
                style={{ color: 'var(--ink-secondary)' }}
              >
                入札なし（流札）
              </div>
              <p className="field-hint">このラウンドのバッジ獲得者はいません</p>
            </>
          )}
        </div>
      )}

      {/* STAGE 2: Ceremonial Gold Round Winner Pedestal + Distinct Matte Obsidian Standings Ledger */}
      {stage === 'STANDINGS' && (
        <div className="reveal-standings-wrap reveal-fade-up">
          <div
            className={`round-winner-pedestal ${isBoard ? 'round-winner-pedestal--board' : ''} ${
              result.outcome !== 'WINNER' ? 'round-winner-pedestal--muted' : ''
            }`}
          >
            <div className="pedestal-eyebrow">
              {result.outcome === 'WINNER'
                ? `♛ ROUND ${result.round} 勝者`
                : `ROUND ${result.round} RESULT`}
            </div>

            {result.outcome === 'WINNER' ? (
              <>
                <div className={`pedestal-name ${isBoard ? 'pedestal-name--board' : ''}`}>
                  {result.winnerName}
                </div>
                <div className="pedestal-meta-row">
                  <span className="pedestal-badge-pill">
                    +{roundBadges} VICTORY {roundBadges > 1 ? 'BADGES' : 'BADGE'}
                  </span>
                  {result.winningBidMs !== null && (
                    <span className="pedestal-time-pill mono">
                      落札時間 {formatMs(result.winningBidMs, precision)}
                    </span>
                  )}
                </div>
              </>
            ) : result.outcome === 'TIE' ? (
              <div className={`pedestal-name ${isBoard ? 'pedestal-name--board' : ''}`} style={{ color: 'var(--ink-primary)' }}>
                同点流札（{result.tiedCount}名同率）
              </div>
            ) : (
              <div className={`pedestal-name ${isBoard ? 'pedestal-name--board' : ''}`} style={{ color: 'var(--ink-secondary)' }}>
                入札なし（流札）
              </div>
            )}
          </div>

          {/* 1.5) Top-3 Anonymized Bid Comparison Bar Graph (length only, no exact seconds, 2nd/3rd anonymous) */}
          {result.topBidBars && result.topBidBars.length > 0 && (
            <div className={`bid-compare-card ${isBoard ? 'bid-compare-card--board' : ''}`}>
              <div className="bid-compare-header">
                <span className="bid-compare-title">BID COMPARISON</span>
                <span className="bid-compare-sub">消費時間の比較（秒数・2位以下の名前は非公開）</span>
              </div>

              <div className="bid-compare-rows" aria-label="上位3名の消費時間比較グラフ">
                {result.topBidBars.map((bar, idx) => (
                  <div key={bar.rank} className="bid-compare-row">
                    <div className="bid-compare-meta">
                      <span
                        className={`bid-compare-rank mono ${
                          bar.isWinner ? 'bid-compare-rank--win' : ''
                        }`}
                      >
                        {bar.rank}位
                      </span>
                      <span
                        className={`bid-compare-name ${
                          bar.isWinner ? 'bid-compare-name--win' : 'bid-compare-name--anon'
                        }`}
                      >
                        {bar.label}
                      </span>
                    </div>
                    <div className="bid-compare-track">
                      <div
                        className={[
                          'bid-compare-fill',
                          bar.isWinner
                            ? 'bid-compare-fill--win'
                            : bar.rank === 2
                              ? 'bid-compare-fill--second'
                              : 'bid-compare-fill--third',
                        ].join(' ')}
                        style={{
                          width: `${(bar.ratio * 100).toFixed(1)}%`,
                          animationDelay: `${120 + idx * 140}ms`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>

              {result.topBidBars.length === 1 && (
                <div className="bid-compare-solo">単独入札（他のプレイヤーは全員パス）</div>
              )}
            </div>
          )}

          {/* 2) Clear Visual Break + Overall Standings Ledger (Cool Matte Obsidian) */}
          <div className="standings-sheet">
            <div className="standings-sheet-header">
              <span className="standings-sheet-title">OVERALL STANDINGS</span>
              <span className="standings-sheet-sub">総合順位・獲得バッジ</span>
            </div>

            <div className="standings-sheet-list" aria-label="総合順位">
              {rankedPlayers.map((row, idx) => {
                const isMe = Boolean(personal && row.player.id === personal.playerId);
                const moveClass =
                  row.rankDelta > 0
                    ? 'ledger-row--up'
                    : row.rankDelta < 0
                      ? 'ledger-row--down'
                      : '';

                return (
                  <div
                    key={row.player.id}
                    className={[
                      'ledger-row',
                      isMe ? 'ledger-row--me' : '',
                      moveClass,
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={{ animationDelay: `${idx * 55}ms` }}
                  >
                    <span className="ledger-pos mono">#{row.currentRank}</span>

                    <div className="ledger-name">
                      <span>
                        {row.player.name}
                        {isMe ? '（あなた）' : ''}
                      </span>
                      {row.isRoundWinner && <span className="ledger-round-dot">+{roundBadges}</span>}
                    </div>

                    <div className="rank-row-delta">
                      {row.rankDelta > 0 ? (
                        <span className="delta-pill delta-pill--up">▲ {row.rankDelta} UP</span>
                      ) : row.rankDelta < 0 ? (
                        <span className="delta-pill delta-pill--down">▼ {Math.abs(row.rankDelta)}</span>
                      ) : (
                        <span className="delta-pill delta-pill--same">—</span>
                      )}
                    </div>

                    <div className="ledger-badges mono">
                      <span className={row.isRoundWinner ? 'rank-badge-pop' : ''}>
                        {row.currentBadges}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {personal && (
            <div className="reveal-my-bid mono">
              あなたの入札：
              {personal.lastRoundMyBidMs !== null && personal.lastRoundMyBidMs !== undefined
                ? formatMs(personal.lastRoundMyBidMs, precision)
                : '不参加（0秒消費）'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
