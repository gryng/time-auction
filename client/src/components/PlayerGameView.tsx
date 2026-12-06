import React, { useEffect, useRef, useState } from 'react';
import { PersonalState, PublicRoomState } from '../../../shared/types';
import { SoundCue } from '../hooks/useSound';
import { formatMs } from '../utils/format';

interface PlayerGameViewProps {
  roomState: PublicRoomState;
  personal: PersonalState | null;
  isHost: boolean;
  clockOffsetMs: number;
  stealthMode: boolean;
  onPress: () => void;
  onRelease: () => void;
  onForceCountdown: () => void;
  onNextRound: () => void;
  onPlaySound: (cue: SoundCue) => void;
}

export const PlayerGameView: React.FC<PlayerGameViewProps> = ({
  roomState,
  personal,
  isHost,
  clockOffsetMs,
  stealthMode,
  onPress,
  onRelease,
  onForceCountdown,
  onNextRound,
  onPlaySound,
}) => {
  const [displayMs, setDisplayMs] = useState(0);
  const [localPressed, setLocalPressed] = useState(false);
  const lastCountdownSecRef = useRef<number | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const isStealthActive =
    stealthMode && (roomState.phase === 'COUNTDOWN' || roomState.phase === 'BIDDING');

  // Sync localPressed when phase resets or server force-releases (e.g., remaining time hits 0)
  useEffect(() => {
    if (roomState.phase === 'READY' || roomState.phase === 'ROUND_RESULT') {
      setLocalPressed(false);
      activePointerIdRef.current = null;
    }
  }, [roomState.phase, roomState.currentRound]);

  useEffect(() => {
    if (personal?.hasReleasedThisRound && roomState.phase === 'BIDDING') {
      setLocalPressed(false);
    }
  }, [personal?.hasReleasedThisRound, roomState.phase]);

  // High-precision animation frame timer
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
        }
        rafId = requestAnimationFrame(update);
      } else if (roomState.phase === 'BIDDING' && roomState.biddingStartedAt !== null) {
        lastCountdownSecRef.current = null;
        const elapsed = Math.max(0, serverNow - roomState.biddingStartedAt);
        setDisplayMs(elapsed);
        rafId = requestAnimationFrame(update);
      } else {
        lastCountdownSecRef.current = null;
        setDisplayMs(0);
      }
    };

    rafId = requestAnimationFrame(update);
    return () => cancelAnimationFrame(rafId);
  }, [roomState.phase, roomState.countdownEndAt, roomState.biddingStartedAt, clockOffsetMs, onPlaySound]);

  // Keyboard Spacebar support for desktop play/testing
  useEffect(() => {
    const canHold =
      !personal?.isExhausted &&
      (roomState.phase === 'READY' ||
        roomState.phase === 'COUNTDOWN' ||
        (roomState.phase === 'BIDDING' && !personal?.hasReleasedThisRound));

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && canHold) {
        e.preventDefault();
        if (!localPressed) {
          setLocalPressed(true);
          onPress();
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        if (localPressed) {
          setLocalPressed(false);
          onRelease();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [roomState.phase, personal?.isExhausted, personal?.hasReleasedThisRound, localPressed, onPress, onRelease]);

  const isExhausted = Boolean(personal?.isExhausted);
  const canInteractPad =
    !isExhausted &&
    (roomState.phase === 'READY' ||
      roomState.phase === 'COUNTDOWN' ||
      (roomState.phase === 'BIDDING' && !personal?.hasReleasedThisRound));

  const isHolding = localPressed || Boolean(personal?.isHolding);

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!canInteractPad) return;
    if (activePointerIdRef.current !== null) return;
    e.preventDefault();
    activePointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setLocalPressed(true);
    navigator.vibrate?.(16);
    onPlaySound('button_press');
    onPress();
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    activePointerIdRef.current = null;
    if (localPressed || personal?.isHolding) {
      setLocalPressed(false);
      navigator.vibrate?.(12);
      onPlaySound('button_release');
      onRelease();
    }
  };

  // Compute live own remaining time if showOwnRemainingTime is ON
  let shownRemainingMs = personal?.remainingMs ?? null;
  if (
    shownRemainingMs !== null &&
    roomState.phase === 'BIDDING' &&
    isHolding &&
    !personal?.hasReleasedThisRound
  ) {
    shownRemainingMs = Math.max(0, shownRemainingMs - displayMs);
  }

  const isFinalRoundDone =
    roomState.phase === 'ROUND_RESULT' &&
    (roomState.currentRound >= roomState.config.totalRounds || roomState.eligiblePlayerCount === 0);

  return (
    <main className="player-stage">
      {/* Top round & own time strip */}
      <div className={`round-strip ${isStealthActive ? 'round-strip--stealth' : ''}`}>
        <span className="round-label">
          ROUND {roomState.currentRound} / {roomState.config.totalRounds}
        </span>
        <span className="mono" style={{ fontSize: '0.82rem', color: isStealthActive ? '#524e47' : 'var(--ink-secondary)' }}>
          {roomState.config.showOwnRemainingTime && shownRemainingMs !== null
            ? `残り ${formatMs(shownRemainingMs, roomState.config.tiePrecisionMs)}`
            : '残り時間：非表示'}
        </span>
      </div>

      {/* Central Timer / Result Header */}
      <section className="timer-readout">
        {roomState.phase === 'READY' && (
          <>
            <div className="timer-digits" style={{ fontSize: '2.1rem', color: 'var(--brass-bright)' }}>
              待機中 ({roomState.readyHoldingCount}/{roomState.eligiblePlayerCount})
            </div>
            <p className="timer-caption">
              {isExhausted
                ? '持ち時間が0のため、このラウンドには参加できません。'
                : '全員がボタンを長押しするとカウントダウンが始まります。'}
            </p>
          </>
        )}

        {roomState.phase === 'COUNTDOWN' && (
          <>
            <div
              className={`timer-digits timer-digits--countdown ${isStealthActive ? 'timer-digits--stealth' : ''}`}
            >
              {(displayMs / 1000).toFixed(1)}
            </div>
            <p className={`timer-caption ${isStealthActive ? 'timer-caption--stealth' : ''}`}>
              不参加（パス）する場合は 0 になる前に離す
            </p>
          </>
        )}

        {roomState.phase === 'BIDDING' && (
          <>
            <div className={`timer-digits ${isStealthActive ? 'timer-digits--stealth' : ''}`}>
              {formatMs(displayMs, roomState.config.tiePrecisionMs)}
            </div>
            <p className={`timer-caption ${isStealthActive ? 'timer-caption--stealth' : ''}`}>
              {isStealthActive ? 'ステルスモード中' : 'オークション進行中'}
            </p>
          </>
        )}

        {roomState.phase === 'ROUND_RESULT' && roomState.lastRoundResult && (
          <div className="panel" style={{ textAlign: 'center', marginTop: 6 }}>
            <span className="hero-eyebrow">ROUND {roomState.lastRoundResult.round} RESULT</span>
            {roomState.lastRoundResult.outcome === 'WINNER' ? (
              <>
                <div
                  style={{
                    fontSize: '1.8rem',
                    fontWeight: 700,
                    color: 'var(--brass-bright)',
                    marginTop: 8,
                  }}
                >
                  {roomState.lastRoundResult.winnerName} 落札！
                </div>
                {roomState.lastRoundResult.winningBidMs !== null && (
                  <div className="mono" style={{ fontSize: '1.15rem', marginTop: 6, color: 'var(--ink-primary)' }}>
                    落札時間：{formatMs(roomState.lastRoundResult.winningBidMs, roomState.config.tiePrecisionMs)}
                  </div>
                )}
              </>
            ) : roomState.lastRoundResult.outcome === 'TIE' ? (
              <>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, marginTop: 8, color: 'var(--ink-primary)' }}>
                  同点流札（{roomState.lastRoundResult.tiedCount}名同率）
                </div>
                <p className="field-hint" style={{ marginTop: 6 }}>
                  バッジ獲得者なし（入札時間は消費されます）
                </p>
              </>
            ) : (
              <>
                <div style={{ fontSize: '1.5rem', fontWeight: 700, marginTop: 8, color: 'var(--ink-secondary)' }}>
                  入札なし（流札）
                </div>
                <p className="field-hint" style={{ marginTop: 6 }}>
                  このラウンドのバッジ獲得者はいません
                </p>
              </>
            )}

            <div className="divider" style={{ margin: '14px 0' }} />
            <p className="mono" style={{ fontSize: '0.84rem', color: 'var(--ink-secondary)' }}>
              あなたの入札：
              {personal?.lastRoundMyBidMs !== null && personal?.lastRoundMyBidMs !== undefined
                ? formatMs(personal.lastRoundMyBidMs, roomState.config.tiePrecisionMs)
                : '不参加（0秒消費）'}
            </p>
          </div>
        )}
      </section>

      {/* Main Tactile Hold Button (hidden in ROUND_RESULT) */}
      {roomState.phase !== 'ROUND_RESULT' ? (
        <div className="hold-pad-wrap">
          <button
            type="button"
            id="auction-hold-button"
            className={[
              'hold-pad',
              isHolding ? 'hold-pad--pressed' : '',
              isStealthActive ? 'hold-pad--stealth' : '',
              !canInteractPad ? 'hold-pad--disabled' : '',
            ]
              .filter(Boolean)
              .join(' ')}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUpOrCancel}
            onPointerCancel={handlePointerUpOrCancel}
            onContextMenu={(e) => e.preventDefault()}
            disabled={!canInteractPad}
          >
            <span className="hold-pad-main">
              {isExhausted
                ? 'TIME 0'
                : roomState.phase === 'BIDDING' && personal?.hasReleasedThisRound
                  ? isStealthActive
                    ? '•'
                    : '離脱済み'
                  : isHolding
                    ? isStealthActive
                      ? 'HOLD'
                      : 'HOLDING'
                    : 'HOLD'}
            </span>
            <span className="hold-pad-sub">
              {isExhausted
                ? '持ち時間を使い切りました'
                : roomState.phase === 'READY'
                  ? isHolding
                    ? 'そのまま押し続けて待機...'
                    : '長押しして準備完了'
                  : roomState.phase === 'COUNTDOWN'
                    ? isHolding
                      ? '参加予定（離すとパス）'
                      : 'パス状態（0までに押せば参加）'
                    : personal?.hasReleasedThisRound
                      ? isStealthActive
                        ? '他プレイヤー終了待ち'
                        : '入札確定・他プレイヤー待機中'
                      : isStealthActive
                        ? '離すと入札確定'
                        : '押し続けている間、時間を消費'}
            </span>
          </button>
        </div>
      ) : (
        <div className="form-stack">
          {isHost ? (
            <button
              type="button"
              id="btn-next-round"
              className="btn btn-primary btn-full"
              onClick={onNextRound}
            >
              {isFinalRoundDone ? '最終結果・感想戦を見る' : `ラウンド ${roomState.currentRound + 1} へ進む`}
            </button>
          ) : (
            <p className="field-hint" style={{ textAlign: 'center' }}>
              {roomState.config.roundAdvanceMode === 'auto'
                ? 'まもなく次のラウンドへ進みます...'
                : 'ホストが次のラウンドへ進めるのをお待ちください（作戦会議タイム）'}
            </p>
          )}
        </div>
      )}

      {/* Host quick override during READY */}
      {isHost && roomState.phase === 'READY' && (
        <button
          type="button"
          id="btn-force-countdown"
          className="btn btn-secondary btn-sm btn-full"
          onClick={onForceCountdown}
        >
          ホスト操作：カウントダウンを強制開始
        </button>
      )}

      {/* Compact Badge Standings (dimmed in stealth mode) */}
      {!isStealthActive && (
        <div className="score-mini-bar" aria-label="現在の獲得バッジ数">
          {roomState.players.map((p) => (
            <div
              key={p.id}
              className={`score-mini-chip ${p.id === personal?.playerId ? 'score-mini-chip--me' : ''}`}
            >
              <span>{p.name}</span>
              <span className="score-mini-badge">{p.badges}</span>
            </div>
          ))}
        </div>
      )}
    </main>
  );
};
