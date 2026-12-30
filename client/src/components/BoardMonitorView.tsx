import React, { useEffect, useRef, useState } from 'react';
import { PublicRoomState } from '../../../shared/types';
import { SoundCue } from '../hooks/useSound';
import { ENGLISH_COUNTDOWN, getCountdownClip, SpeakOptions } from '../hooks/useVoiceGM';
import { formatMs } from '../utils/format';
import { RoundResultReveal } from './RoundResultReveal';

interface BoardMonitorViewProps {
  roomState: PublicRoomState;
  isHost: boolean;
  clockOffsetMs: number;
  onForceCountdown: () => void;
  onNextRound: () => void;
  onPlaySound: (cue: SoundCue) => void;
  onSpeak?: (text: string, opts?: SpeakOptions) => Promise<void> | void;
}

export const BoardMonitorView: React.FC<BoardMonitorViewProps> = ({
  roomState,
  isHost,
  clockOffsetMs,
  onForceCountdown,
  onNextRound,
  onPlaySound,
  onSpeak,
}) => {
  const [displayMs, setDisplayMs] = useState(0);
  const lastCountdownSecRef = useRef<number | null>(null);

  useEffect(() => {
    let rafId = 0;

    const update = () => {
      const serverNow = Date.now() + clockOffsetMs;
      if (roomState.phase === 'COUNTDOWN' && roomState.countdownEndAt !== null) {
        const rem = Math.max(0, roomState.countdownEndAt - serverNow);
        setDisplayMs(rem);
        const secCeil = Math.ceil(rem / 1000);
        if (secCeil > 0 && secCeil !== lastCountdownSecRef.current) {
          lastCountdownSecRef.current = secCeil;
          onPlaySound('countdown_tick');
          const word = ENGLISH_COUNTDOWN[secCeil] ?? String(secCeil);
          onSpeak?.(word, {
            clip: getCountdownClip(secCeil),
            lang: 'en-US',
            rate: 1.04,
            maxWaitMs: 950,
          });
        }
        rafId = requestAnimationFrame(update);
      } else if (roomState.phase === 'BIDDING' && roomState.biddingStartedAt !== null) {
        lastCountdownSecRef.current = null;
        setDisplayMs(Math.max(0, serverNow - roomState.biddingStartedAt));
        rafId = requestAnimationFrame(update);
      } else {
        lastCountdownSecRef.current = null;
        setDisplayMs(0);
      }
    };

    rafId = requestAnimationFrame(update);
    return () => cancelAnimationFrame(rafId);
  }, [roomState.phase, roomState.countdownEndAt, roomState.biddingStartedAt, clockOffsetMs, onPlaySound]);

  const isFinalRoundDone =
    roomState.phase === 'ROUND_RESULT' &&
    (roomState.currentRound >= roomState.config.totalRounds || roomState.eligiblePlayerCount === 0);

  return (
    <main className="board-layout">
      {/* Giant Central Scoreboard */}
      <section className="board-center">
        <span className="board-round-tag">
          ROUND {roomState.currentRound} OF {roomState.config.totalRounds}
        </span>

        {roomState.config.dokiDokiMode && roomState.phase !== 'ROUND_RESULT' && (
          <div
            className={[
              'stakes-pill',
              'stakes-pill--board',
              roomState.currentRoundBadges === 3
                ? 'stakes-pill--x3'
                : roomState.currentRoundBadges === 2
                  ? 'stakes-pill--x2'
                  : 'stakes-pill--x1',
            ].join(' ')}
          >
            {roomState.currentRoundBadges === 3
              ? '♛ JACKPOT ROUND — 獲得バッジ ×3 ♛'
              : roomState.currentRoundBadges === 2
                ? '★ BONUS ROUND — 獲得バッジ ×2 ★'
                : '獲得バッジ ×1'}
          </div>
        )}

        {roomState.phase === 'READY' && (
          <>
            <div className="board-giant-timer" style={{ fontSize: 'clamp(2.4rem, 7vw, 4.5rem)', color: 'var(--brass-bright)' }}>
              HOLD TO START
            </div>
            <p style={{ fontSize: '1.1rem', color: 'var(--ink-secondary)' }}>
              全員がスマホのボタンを長押しするとカウントダウン開始（{roomState.readyHoldingCount} /{' '}
              {roomState.eligiblePlayerCount}）
            </p>
            {isHost && (
              <button
                type="button"
                id="board-force-countdown"
                className="btn btn-secondary"
                style={{ marginTop: 10 }}
                onClick={onForceCountdown}
              >
                カウントダウンを強制開始
              </button>
            )}
          </>
        )}

        {roomState.phase === 'COUNTDOWN' && (
          <>
            <div className="board-giant-timer board-giant-timer--countdown">
              {(displayMs / 1000).toFixed(1)}
            </div>
            <p style={{ fontSize: '1.1rem', color: 'var(--ink-secondary)' }}>
              不参加（パス）する場合は 0 になる前にボタンを離してください
            </p>
          </>
        )}

        {roomState.phase === 'BIDDING' && (
          <>
            <div className="board-giant-timer">
              {formatMs(displayMs, roomState.config.tiePrecisionMs)}
            </div>
            <p style={{ fontSize: '1.05rem', color: 'var(--ink-secondary)' }}>
              AUCTION IN PROGRESS — 最後の1名が離すまで計測中
            </p>
          </>
        )}

        {roomState.phase === 'ROUND_RESULT' && roomState.lastRoundResult && (
          <>
            <RoundResultReveal
              roomState={roomState}
              variant="board"
              onPlaySound={onPlaySound}
              onSpeak={onSpeak}
            />

            {isHost && (
              <button
                type="button"
                id="board-next-round"
                className="btn btn-primary"
                style={{ marginTop: 14, minWidth: 260 }}
                onClick={onNextRound}
              >
                {isFinalRoundDone ? '最終結果・感想戦を表示' : `ラウンド ${roomState.currentRound + 1} へ進む`}
              </button>
            )}
          </>
        )}
      </section>

      {/* Player Badges Grid (hidden during ROUND_RESULT to avoid spoiling the dramatic reveal) */}
      {roomState.phase !== 'ROUND_RESULT' && (
        <section className="board-players-grid" aria-label="プレイヤー獲得バッジ一覧">
          {roomState.players.map((p) => (
            <div
              key={p.id}
              className={[
                'board-player-card',
                roomState.phase === 'READY' && p.isReadyHolding ? 'board-player-card--ready' : '',
                p.isExhausted ? 'board-player-card--exhausted' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span className="board-player-name">{p.name}</span>
                {roomState.phase === 'READY' && !p.isExhausted && (
                  <span className="tag" style={{ opacity: p.isReadyHolding ? 1 : 0.3 }}>
                    {p.isReadyHolding ? 'READY' : 'WAIT'}
                  </span>
                )}
                {p.isExhausted && <span className="tag tag--crimson">TIME 0</span>}
              </div>
              <div className="board-badges-row">
                <span style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>BADGES</span>
                <span className="board-badge-count">{p.badges}</span>
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Recent Round History Strip (hidden during ROUND_RESULT to avoid spoiling the reveal) */}
      {roomState.phase !== 'ROUND_RESULT' && roomState.roundHistory.length > 0 && (
        <section className="panel" style={{ padding: '14px 18px' }}>
          <div className="panel-header" style={{ marginBottom: 10 }}>
            <h2 className="panel-title">ラウンド履歴</h2>
          </div>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
            {roomState.roundHistory.map((h) => (
              <div
                key={h.round}
                style={{
                  flex: '0 0 auto',
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'var(--bg-obsidian)',
                  border: '1px solid var(--border-subtle)',
                  minWidth: 112,
                }}
              >
                <div className="mono" style={{ fontSize: '0.7rem', color: 'var(--ink-muted)' }}>
                  R{h.round}
                  {h.badgeValue > 1 && (
                    <span style={{ color: 'var(--brass-bright)', marginLeft: 4, fontWeight: 700 }}>
                      ×{h.badgeValue}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    fontSize: '0.84rem',
                    fontWeight: 700,
                    color: h.outcome === 'WINNER' ? 'var(--brass-bright)' : 'var(--ink-secondary)',
                    marginTop: 2,
                  }}
                >
                  {h.outcome === 'WINNER' ? h.winnerName : h.outcome === 'TIE' ? '同点流札' : '入札なし'}
                </div>
                {h.winningBidMs !== null && (
                  <div className="mono" style={{ fontSize: '0.74rem', color: 'var(--ink-secondary)' }}>
                    {formatMs(h.winningBidMs, roomState.config.tiePrecisionMs)}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
};
