import React, { useEffect, useRef, useState } from 'react';
import { PersonalState, PublicRoomState } from '../../../shared/types';
import { SoundCue } from '../hooks/useSound';
import { ENGLISH_COUNTDOWN, SpeakOptions } from '../hooks/useVoiceGM';
import { formatMs } from '../utils/format';
import { RoundResultReveal } from './RoundResultReveal';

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
  onSpeak?: (text: string, opts?: SpeakOptions) => Promise<void> | void;
}

const RING_RADIUS = 152;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export const PlayerGameView: React.FC<PlayerGameViewProps> = ({
  roomState,
  personal,
  isHost,
  clockOffsetMs,
  stealthMode,
  onPress,
  onRelease,
  onNextRound,
  onPlaySound,
  onSpeak,
}) => {
  const [displayMs, setDisplayMs] = useState(0);
  const [localPressed, setLocalPressed] = useState(false);
  const lastCountdownSecRef = useRef<number | null>(null);
  const lastDrainPulseSecRef = useRef<number>(0);
  const activePointerIdRef = useRef<number | null>(null);

  const isStealthActive =
    stealthMode && (roomState.phase === 'COUNTDOWN' || roomState.phase === 'BIDDING');

  // Sync localPressed when phase resets or server force-releases (e.g., remaining time hits 0)
  useEffect(() => {
    if (roomState.phase === 'READY' || roomState.phase === 'ROUND_RESULT') {
      setLocalPressed(false);
      activePointerIdRef.current = null;
      lastDrainPulseSecRef.current = 0;
    }
  }, [roomState.phase, roomState.currentRound]);

  useEffect(() => {
    if (personal?.hasReleasedThisRound && roomState.phase === 'BIDDING') {
      setLocalPressed(false);
    }
  }, [personal?.hasReleasedThisRound, roomState.phase]);

  const isExhausted = Boolean(personal?.isExhausted);
  const isHolding = localPressed || Boolean(personal?.isHolding);
  const isActivelyDraining =
    roomState.phase === 'BIDDING' && isHolding && !personal?.hasReleasedThisRound && !isExhausted;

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
          const word = ENGLISH_COUNTDOWN[secCeil] ?? String(secCeil);
          onSpeak?.(word, { lang: 'en-US', rate: 1.04, maxWaitMs: 950 });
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

  // Subtle 1-second haptic heartbeat while actively burning life
  useEffect(() => {
    if (!isActivelyDraining) return;
    const secFloor = Math.floor(displayMs / 1000);
    if (secFloor > 0 && secFloor !== lastDrainPulseSecRef.current) {
      lastDrainPulseSecRef.current = secFloor;
      navigator.vibrate?.(10);
    }
  }, [isActivelyDraining, displayMs]);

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

  const canInteractPad =
    !isExhausted &&
    (roomState.phase === 'READY' ||
      roomState.phase === 'COUNTDOWN' ||
      (roomState.phase === 'BIDDING' && !personal?.hasReleasedThisRound));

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

  // Compute live own remaining life if showOwnRemainingTime is ON
  const initialMs = Math.max(1000, roomState.config.initialTimeSec * 1000);
  const canShowLife = roomState.config.showOwnRemainingTime && personal?.remainingMs !== null && personal?.remainingMs !== undefined;
  let liveRemainingMs = canShowLife ? (personal!.remainingMs as number) : null;
  if (liveRemainingMs !== null && isActivelyDraining) {
    liveRemainingMs = Math.max(0, liveRemainingMs - displayMs);
  }

  const lifeRatio = liveRemainingMs !== null ? Math.max(0, Math.min(1, liveRemainingMs / initialMs)) : 1;
  const lifeTier: 'high' | 'mid' | 'low' =
    lifeRatio > 0.5 ? 'high' : lifeRatio > 0.25 ? 'mid' : 'low';
  const ringDashOffset = RING_CIRCUMFERENCE * (1 - lifeRatio);

  const isFinalRoundDone =
    roomState.phase === 'ROUND_RESULT' &&
    (roomState.currentRound >= roomState.config.totalRounds || roomState.eligiblePlayerCount === 0);

  return (
    <main className="player-stage">
      {/* Ominous crimson edge vignette while actively burning life (disabled in Stealth Mode) */}
      {isActivelyDraining && !isStealthActive && (
        <div
          className={`life-vignette ${lifeTier === 'low' ? 'life-vignette--critical' : ''}`}
          aria-hidden="true"
        />
      )}

      {/* Top round strip */}
      <div className={`round-strip ${isStealthActive ? 'round-strip--stealth' : ''}`}>
        <span className="round-label">
          ROUND {roomState.currentRound} / {roomState.config.totalRounds}
        </span>
        {!canShowLife && (
          <span className="mono" style={{ fontSize: '0.78rem', color: isStealthActive ? '#46433e' : 'var(--ink-muted)' }}>
            LIFE 非表示
          </span>
        )}
        {canShowLife && (
          <span
            className="mono"
            style={{
              fontSize: '0.74rem',
              letterSpacing: '0.1em',
              color: isStealthActive
                ? '#4c4740'
                : isActivelyDraining
                  ? 'var(--crimson-bright)'
                  : 'var(--ink-muted)',
            }}
          >
            {isActivelyDraining ? '● DRAINING' : `${Math.round(lifeRatio * 100)}%`}
          </span>
        )}
      </div>

      {/* Live Life Gauge Bar (shown whenever showOwnRemainingTime is ON, except during full ROUND_RESULT) */}
      {canShowLife && liveRemainingMs !== null && roomState.phase !== 'ROUND_RESULT' && (
        <section
          className={[
            'life-meter',
            `life-meter--${lifeTier}`,
            isActivelyDraining ? 'life-meter--draining' : '',
            isStealthActive ? 'life-meter--stealth' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          aria-label="残りライフ（持ち時間）"
        >
          <div className="life-meter-header">
            <span className="life-meter-label">LIFE</span>
            <div className="life-meter-numbers">
              {isActivelyDraining && (
                <span className="life-drain-delta mono">
                  -{formatMs(displayMs, roomState.config.tiePrecisionMs)}
                </span>
              )}
              <span className="life-meter-time mono">
                {formatMs(liveRemainingMs, roomState.config.tiePrecisionMs)}
              </span>
            </div>
          </div>
          <div className="life-bar-track">
            <div
              className="life-bar-fill"
              style={{ width: `${(lifeRatio * 100).toFixed(2)}%` }}
            />
          </div>
        </section>
      )}

      {/* Central Timer / Result Header */}
      <section className="timer-readout">
        {roomState.phase === 'READY' && (
          <>
            <div className="timer-digits" style={{ fontSize: '2.05rem', color: 'var(--brass-bright)' }}>
              待機中 ({roomState.readyHoldingCount}/{roomState.eligiblePlayerCount})
            </div>
            <p className="timer-caption">
              {isExhausted
                ? 'ライフが0のため、このラウンドには参加できません。'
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
              {isStealthActive
                ? 'ステルスモード中'
                : isActivelyDraining
                  ? 'あなたのライフを削っています...'
                  : 'オークション進行中'}
            </p>
          </>
        )}

        {roomState.phase === 'ROUND_RESULT' && roomState.lastRoundResult && (
          <div className="panel" style={{ marginTop: 6 }}>
            <RoundResultReveal
              roomState={roomState}
              personal={personal}
              variant="mobile"
              onPlaySound={onPlaySound}
              onSpeak={onSpeak}
            />
          </div>
        )}
      </section>

      {/* Main Tactile Hold Medallion with Circular Draining Life Ring */}
      {roomState.phase !== 'ROUND_RESULT' ? (
        <div className="hold-pad-wrap">
          <div className="hold-pad-ring-wrap">
            {canShowLife && (
              <svg
                className={[
                  'hold-ring-svg',
                  `hold-ring-svg--${lifeTier}`,
                  isActivelyDraining ? 'hold-ring-svg--draining' : '',
                  isStealthActive ? 'hold-ring-svg--stealth' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                viewBox="0 0 320 320"
                aria-hidden="true"
              >
                <circle className="hold-ring-track" cx="160" cy="160" r={RING_RADIUS} />
                <circle
                  className="hold-ring-progress"
                  cx="160"
                  cy="160"
                  r={RING_RADIUS}
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={ringDashOffset}
                />
              </svg>
            )}

            <button
              type="button"
              id="auction-hold-button"
              className={[
                'hold-pad',
                isHolding ? 'hold-pad--pressed' : '',
                isActivelyDraining ? 'hold-pad--draining' : '',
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
                  ? 'LIFE 0'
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
                  ? 'ライフを使い切りました'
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
                          : '押している間、ライフを消費'}
              </span>
            </button>
          </div>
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

      {/* Compact Badge Standings (hidden during stealth mode and during full ROUND_RESULT ranking) */}
      {!isStealthActive && roomState.phase !== 'ROUND_RESULT' && (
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
