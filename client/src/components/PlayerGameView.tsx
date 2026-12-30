import React, { useEffect, useRef, useState } from 'react';
import { PersonalState, PublicRoomState } from '../../../shared/types';
import { SoundCue } from '../hooks/useSound';
import { ENGLISH_COUNTDOWN, getCountdownClip, SpeakOptions } from '../hooks/useVoiceGM';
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

const FUSE_SPARKS = [
  { id: 0, dx: '14px', dy: '-18px', delay: '0s', dur: '0.42s', size: 4 },
  { id: 1, dx: '22px', dy: '-8px', delay: '0.08s', dur: '0.48s', size: 3 },
  { id: 2, dx: '10px', dy: '16px', delay: '0.15s', dur: '0.38s', size: 3.5 },
  { id: 3, dx: '-12px', dy: '-20px', delay: '0.22s', dur: '0.44s', size: 3 },
  { id: 4, dx: '26px', dy: '6px', delay: '0.29s', dur: '0.52s', size: 2.5 },
  { id: 5, dx: '-8px', dy: '18px', delay: '0.35s', dur: '0.4s', size: 3 },
  { id: 6, dx: '18px', dy: '-14px', delay: '0.12s', dur: '0.34s', size: 2.5 },
];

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
  const [milestonePulseKey, setMilestonePulseKey] = useState(0);
  const lastCountdownSecRef = useRef<number | null>(null);
  const lastDrainStepRef = useRef<number>(0);
  const activePointerIdRef = useRef<number | null>(null);

  const isStealthActive =
    stealthMode && (roomState.phase === 'COUNTDOWN' || roomState.phase === 'BIDDING');

  // Sync localPressed when phase resets or server force-releases (e.g., remaining time hits 0)
  useEffect(() => {
    if (roomState.phase === 'READY' || roomState.phase === 'ROUND_RESULT') {
      setLocalPressed(false);
      activePointerIdRef.current = null;
      lastDrainStepRef.current = 0;
      setMilestonePulseKey(0);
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

  // Gentle "コツン" haptic + visual pulse every 10 seconds while actively bidding
  useEffect(() => {
    if (!isActivelyDraining) return;
    const step = Math.floor(displayMs / 10000);
    if (step > 0 && step !== lastDrainStepRef.current) {
      lastDrainStepRef.current = step;
      if (step % 6 === 0) {
        // Every 1 minute: crisp subtle double tap
        navigator.vibrate?.([14, 55, 14]);
      } else {
        // Every 10 seconds: gentle single tap
        navigator.vibrate?.(12);
      }
      setMilestonePulseKey((k) => k + 1);
    }
  }, [isActivelyDraining, displayMs]);

  // Block browser long-press context menu, text selection, and pinch-zoom during active round phases
  useEffect(() => {
    if (roomState.phase === 'ROUND_RESULT') return;
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener('contextmenu', prevent);
    document.addEventListener('selectstart', prevent);
    document.addEventListener('gesturestart', prevent);
    return () => {
      document.removeEventListener('contextmenu', prevent);
      document.removeEventListener('selectstart', prevent);
      document.removeEventListener('gesturestart', prevent);
    };
  }, [roomState.phase]);

  // Reset stuck pointer capture if phone switches apps or receives a call/notification mid-hold
  useEffect(() => {
    const resetStuckPointer = () => {
      if (activePointerIdRef.current !== null || localPressed) {
        activePointerIdRef.current = null;
        setLocalPressed(false);
        if (roomState.phase === 'READY' || roomState.phase === 'COUNTDOWN') {
          onRelease();
        }
      }
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') resetStuckPointer();
    };
    window.addEventListener('blur', resetStuckPointer);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('blur', resetStuckPointer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [localPressed, roomState.phase, onRelease]);

  // Keyboard Spacebar support for desktop play/testing (ignored while modal dialog is open)
  useEffect(() => {
    const canHold =
      !personal?.isExhausted &&
      (roomState.phase === 'READY' ||
        roomState.phase === 'COUNTDOWN' ||
        (roomState.phase === 'BIDDING' && !personal?.hasReleasedThisRound));

    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('[role="dialog"]')) return;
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
        if (localPressed) {
          e.preventDefault();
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

  // Exact (x, y) tip of the receding circular fuse in 320x320 coordinate space
  const tipAngle = -Math.PI / 2 + 2 * Math.PI * lifeRatio;
  const tipLeftPct = ((160 + RING_RADIUS * Math.cos(tipAngle)) / 320) * 100;
  const tipTopPct = ((160 + RING_RADIUS * Math.sin(tipAngle)) / 320) * 100;
  const showFuseFire = isActivelyDraining && lifeRatio > 0.002;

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
        {roomState.config.dokiDokiMode && roomState.phase !== 'ROUND_RESULT' && (
          <span
            className={[
              'stakes-pill',
              isStealthActive
                ? 'stakes-pill--stealth'
                : roomState.currentRoundBadges === 3
                  ? 'stakes-pill--x3'
                  : roomState.currentRoundBadges === 2
                    ? 'stakes-pill--x2'
                    : 'stakes-pill--x1',
            ].join(' ')}
          >
            {roomState.currentRoundBadges === 3
              ? '♛ ×3'
              : roomState.currentRoundBadges === 2
                ? '★ ×2'
                : '×1'}
          </span>
        )}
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
            {isActivelyDraining ? '● BURNING' : `${Math.round(lifeRatio * 100)}%`}
          </span>
        )}
      </div>

      {/* Live Life Fuse Bar (shown whenever showOwnRemainingTime is ON, except during full ROUND_RESULT) */}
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
            {showFuseFire && (
              <div
                className={`fuse-tip ${isStealthActive ? 'fuse-tip--stealth' : ''}`}
                style={{ left: `${(lifeRatio * 100).toFixed(2)}%` }}
                aria-hidden="true"
              >
                <span className="fuse-ember" />
                {!isStealthActive &&
                  FUSE_SPARKS.map((sp) => (
                    <span
                      key={sp.id}
                      className="fuse-spark"
                      style={
                        {
                          width: sp.size,
                          height: sp.size,
                          '--sp-dx': sp.dx,
                          '--sp-dy': sp.dy,
                          animationDelay: sp.delay,
                          animationDuration: sp.dur,
                        } as React.CSSProperties
                      }
                    />
                  ))}
              </div>
            )}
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
                  ? '導火線が燃えています...'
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

      {/* Main Tactile Hold Medallion with Circular Burning Fuse Ring */}
      {roomState.phase !== 'ROUND_RESULT' ? (
        <div className="hold-pad-wrap">
          <div className="hold-pad-ring-wrap">
            {canShowLife && (
              <>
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

                {showFuseFire && (
                  <div
                    className={`fuse-tip fuse-tip--ring ${isStealthActive ? 'fuse-tip--stealth' : ''}`}
                    style={{
                      left: `${tipLeftPct.toFixed(2)}%`,
                      top: `${tipTopPct.toFixed(2)}%`,
                    }}
                    aria-hidden="true"
                  >
                    <span className="fuse-ember" />
                    {!isStealthActive &&
                      FUSE_SPARKS.map((sp) => (
                        <span
                          key={sp.id}
                          className="fuse-spark"
                          style={
                            {
                              width: sp.size,
                              height: sp.size,
                              '--sp-dx': sp.dx,
                              '--sp-dy': sp.dy,
                              animationDelay: sp.delay,
                              animationDuration: sp.dur,
                            } as React.CSSProperties
                          }
                        />
                      ))}
                  </div>
                )}
              </>
            )}

            {milestonePulseKey > 0 && isActivelyDraining && (
              <span
                key={milestonePulseKey}
                className={`hold-milestone-ripple ${isStealthActive ? 'hold-milestone-ripple--stealth' : ''}`}
                aria-hidden="true"
              />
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
