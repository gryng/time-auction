import React, { useEffect, useMemo, useState } from 'react';
import { PersonalState, PublicPlayer, PublicRoomState } from '../../../shared/types';
import { SoundCue } from '../hooks/useSound';
import { formatMs } from '../utils/format';

interface RoundResultRevealProps {
  roomState: PublicRoomState;
  personal?: PersonalState | null;
  variant: 'mobile' | 'board';
  onPlaySound: (cue: SoundCue) => void;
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

export const RoundResultReveal: React.FC<RoundResultRevealProps> = ({
  roomState,
  personal,
  variant,
  onPlaySound,
}) => {
  const result = roomState.lastRoundResult;
  const [stage, setStage] = useState<'ANNOUNCING' | 'WINNER' | 'STANDINGS'>('ANNOUNCING');
  const [scoreCountedUp, setScoreCountedUp] = useState(false);

  const isBoard = variant === 'board';
  const precision = roomState.config.tiePrecisionMs;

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

  // Choreography timeline per round
  useEffect(() => {
    if (!result) return;
    setStage('ANNOUNCING');
    setScoreCountedUp(false);
    onPlaySound('reveal_suspense');

    const tWinner = setTimeout(() => {
      setStage('WINNER');
      onPlaySound(result.outcome === 'WINNER' ? 'round_end_winner' : 'round_end_nobid');
    }, 1350);

    const tScoreUp = setTimeout(() => {
      if (result.outcome === 'WINNER') {
        setScoreCountedUp(true);
        onPlaySound('score_up');
      }
    }, 2050);

    const tStandings = setTimeout(() => {
      setScoreCountedUp(true);
      setStage('STANDINGS');
    }, result.outcome === 'WINNER' ? 3100 : 2500);

    return () => {
      clearTimeout(tWinner);
      clearTimeout(tScoreUp);
      clearTimeout(tStandings);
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

      {/* STAGE 1: Dramatic Winner Reveal + Score +1 Count-Up */}
      {stage === 'WINNER' && (
        <div className="reveal-stage reveal-winner-impact">
          {result.outcome === 'WINNER' && winnerRow ? (
            <>
              <span className="reveal-winner-eyebrow">WINNER</span>
              <div className={`reveal-winner-name ${isBoard ? 'reveal-winner-name--board' : ''}`}>
                {result.winnerName}
              </div>
              {result.winningBidMs !== null && (
                <div className="mono reveal-winning-time">
                  落札時間 {formatMs(result.winningBidMs, precision)}
                </div>
              )}

              <div className={`reveal-score-box ${scoreCountedUp ? 'reveal-score-box--pop' : ''}`}>
                <span className="reveal-score-label">BADGES</span>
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
              <div className={`reveal-winner-name ${isBoard ? 'reveal-winner-name--board' : ''}`} style={{ color: 'var(--ink-primary)' }}>
                同点流札（{result.tiedCount}名同率）
              </div>
              {result.winningBidMs !== null && (
                <div className="mono reveal-winning-time">
                  {formatMs(result.winningBidMs, precision)}
                </div>
              )}
              <p className="field-hint">バッジ獲得者なし（入札時間は消費されます）</p>
            </>
          ) : (
            <>
              <span className="hero-eyebrow">NO BIDS</span>
              <div className={`reveal-winner-name ${isBoard ? 'reveal-winner-name--board' : ''}`} style={{ color: 'var(--ink-secondary)' }}>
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
          <div className="reveal-summary-banner">
            <div className="reveal-summary-left">
              <span className="hero-eyebrow">ROUND {result.round}</span>
              {result.outcome === 'WINNER' ? (
                <div className="reveal-summary-winner">
                  <span className="reveal-winner-prefix">WINNER</span>
                  <span>{result.winnerName}</span>
                  <span className="tag">+1</span>
                </div>
              ) : result.outcome === 'TIE' ? (
                <div className="reveal-summary-winner" style={{ color: 'var(--ink-primary)' }}>
                  同点流札（{result.tiedCount}名同率）
                </div>
              ) : (
                <div className="reveal-summary-winner" style={{ color: 'var(--ink-secondary)' }}>
                  入札なし（流札）
                </div>
              )}
            </div>
            {result.winningBidMs !== null && (
              <div className="mono reveal-summary-time">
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
