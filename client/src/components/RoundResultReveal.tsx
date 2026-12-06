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
  const [stage, setStage] = useState<'ANNOUNCING' | 'WINNER' | 'STANDINGS'>('ANNOUNCING');
  const [scoreCountedUp, setScoreCountedUp] = useState(false);

  const isBoard = variant === 'board';
  const precision = roomState.config.tiePrecisionMs;
  const didIWin = Boolean(
    result?.outcome === 'WINNER' && personal?.playerId && result.winnerId === personal.playerId
  );

  const rankedPlayers = useMemo<RankedPlayer[]>(() => {
    const winnerId = result?.outcome === 'WINNER' ? result.winnerId : null;
    const prevEntries = roomState.players.map((p) => ({
      id: p.id,
      badges: p.id === winnerId ? Math.max(0, p.badges - 1) : p.badges,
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
        const prevBadges = isRoundWinner ? Math.max(0, p.badges - 1) : p.badges;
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
  }, [roomState.players, result?.outcome, result?.winnerId]);

  const winnerRow = useMemo(
    () => rankedPlayers.find((r) => r.isRoundWinner) ?? null,
    [rankedPlayers]
  );

  // Choreography timeline per round — waits for each GM line to finish speaking before advancing!
  useEffect(() => {
    if (!result) return;
    let cancelled = false;

    const runSequence = async () => {
      setStage('ANNOUNCING');
      setScoreCountedUp(false);
      onPlaySound('reveal_suspense');

      const announceLine =
        result.outcome === 'WINNER' ? '落札者が決まりました。' : 'オークション終了。';
      await Promise.all([
        waitMs(1400),
        Promise.resolve(onSpeak?.(announceLine, { maxWaitMs: 3500 })),
      ]);
      if (cancelled) return;

      // Stage 1: Winner Reveal
      setStage('WINNER');
      onPlaySound(result.outcome === 'WINNER' ? 'round_end_winner' : 'round_end_nobid');
      if (result.outcome === 'WINNER' && personal?.playerId && result.winnerId === personal.playerId) {
        navigator.vibrate?.([35, 50, 90]);
      }

      const winnerLine =
        result.outcome === 'WINNER'
          ? `ウィナー、${result.winnerName}さん。バッジを獲得しました。`
          : result.outcome === 'TIE'
            ? '同点のため、流札となりました。'
            : '入札者がいないため、流札となりました。';

      const winnerSpeechPromise = Promise.resolve(onSpeak?.(winnerLine, { maxWaitMs: 4500 }));

      if (result.outcome === 'WINNER') {
        await waitMs(950);
        if (cancelled) return;
        setScoreCountedUp(true);
        onPlaySound('score_up');
      }

      await Promise.all([waitMs(result.outcome === 'WINNER' ? 1600 : 1500), winnerSpeechPromise]);
      if (cancelled) return;

      // Extra brief beat after voice finishes before sliding to standings
      await waitMs(450);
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

  return (
    <div
      className={`reveal-container ${isBoard ? 'reveal-container--board' : ''}`}
      onClick={stage !== 'STANDINGS' ? skipReveal : undefined}
    >
      {/* STAGE 0: Suspense Announcement */}
      {stage === 'ANNOUNCING' && (
        <div className="reveal-stage reveal-fade-up">
          <span className="hero-eyebrow">ROUND {result.round}</span>
          <div className={`reveal-announce-text ${isBoard ? 'reveal-announce-text--board' : ''}`}>
            {result.outcome === 'WINNER' ? '落札者が決まりました' : 'オークション終了'}
          </div>
          <div className="reveal-sweep-track">
            <div className="reveal-sweep-bar" />
          </div>
        </div>
      )}

      {/* STAGE 1: Luxurious Winner Celebration + Gold Foil Shower + Score +1 Count-Up */}
      {stage === 'WINNER' && (
        <div
          className={`reveal-stage reveal-winner-impact ${
            result.outcome === 'WINNER' ? 'reveal-celebration-stage' : ''
          }`}
        >
          {result.outcome === 'WINNER' && winnerRow ? (
            <>
              {/* Golden radial spotlight burst + cascading gold foil particles */}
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

              {/* Engraved Brass Crown Crest */}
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

              {didIWin && <span className="celebration-you-won">★ YOU WON THIS ROUND ★</span>}

              <span className={`reveal-winner-eyebrow ${isBoard ? 'reveal-winner-eyebrow--board' : ''}`}>
                WINNER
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
                  {scoreCountedUp && <span className="reveal-plus-one">+1</span>}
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
                同点流札（{result.tiedCount}名同率）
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

      {/* STAGE 2: Winner Summary + Full Live Standings with Rank Movement */}
      {stage === 'STANDINGS' && (
        <div className="reveal-standings-wrap reveal-fade-up">
          <div className={`reveal-summary-banner ${isBoard ? 'reveal-summary-banner--board' : ''}`}>
            <div className="reveal-summary-left">
              <span className="hero-eyebrow">ROUND {result.round} WINNER</span>
              {result.outcome === 'WINNER' ? (
                <div className={`reveal-summary-winner ${isBoard ? 'reveal-summary-winner--board' : ''}`}>
                  {!isBoard && <span className="reveal-winner-prefix">WINNER</span>}
                  <span>{result.winnerName}</span>
                  <span className="tag">+1 BADGE</span>
                </div>
              ) : result.outcome === 'TIE' ? (
                <div
                  className={`reveal-summary-winner ${isBoard ? 'reveal-summary-winner--board' : ''}`}
                  style={{ color: 'var(--ink-primary)' }}
                >
                  同点流札（{result.tiedCount}名同率）
                </div>
              ) : (
                <div
                  className={`reveal-summary-winner ${isBoard ? 'reveal-summary-winner--board' : ''}`}
                  style={{ color: 'var(--ink-secondary)' }}
                >
                  入札なし（流札）
                </div>
              )}
            </div>
            {result.winningBidMs !== null && (
              <div className={`mono reveal-summary-time ${isBoard ? 'reveal-summary-time--board' : ''}`}>
                {formatMs(result.winningBidMs, precision)}
              </div>
            )}
          </div>

          <div className="reveal-ranking-list" aria-label="現在の順位">
            {rankedPlayers.map((row, idx) => {
              const isMe = Boolean(personal && row.player.id === personal.playerId);
              const moveClass =
                row.rankDelta > 0
                  ? 'rank-row--up'
                  : row.rankDelta < 0
                    ? 'rank-row--down'
                    : '';

              return (
                <div
                  key={row.player.id}
                  className={[
                    'rank-row',
                    row.isRoundWinner ? 'rank-row--winner' : '',
                    isMe ? 'rank-row--me' : '',
                    moveClass,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  style={{ animationDelay: `${idx * 55}ms` }}
                >
                  <span className="rank-row-pos mono">#{row.currentRank}</span>

                  <div className="rank-row-name">
                    <span>
                      {row.player.name}
                      {isMe ? '（あなた）' : ''}
                    </span>
                    {row.isRoundWinner && <span className="rank-win-pill">WINNER +1</span>}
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

                  <div className="rank-row-badges mono">
                    <span className={row.isRoundWinner ? 'rank-badge-pop' : ''}>
                      {row.currentBadges}
                    </span>
                  </div>
                </div>
              );
            })}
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
