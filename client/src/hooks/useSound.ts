import { useCallback, useEffect, useRef, useState } from 'react';

export type SoundCue =
  | 'countdown_tick'
  | 'countdown_start'
  | 'bidding_start'
  | 'reveal_suspense'
  | 'reveal_drumroll'
  | 'score_up'
  | 'round_end_winner'
  | 'round_end_nobid'
  | 'game_over'
  | 'button_press'
  | 'button_release';

export function useSound(defaultEnabled: boolean) {
  const [enabled, setEnabled] = useState(defaultEnabled);
  const ctxRef = useRef<AudioContext | null>(null);

  const ensureContext = useCallback(() => {
    if (typeof window === 'undefined') return null;
    if (!ctxRef.current) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        ctxRef.current = new AudioCtx();
      }
    }
    if (ctxRef.current && ctxRef.current.state === 'suspended') {
      ctxRef.current.resume().catch(() => {});
    }
    return ctxRef.current;
  }, []);

  useEffect(() => {
    const unlock = () => {
      ensureContext();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, [ensureContext]);

  const play = useCallback(
    (cue: SoundCue) => {
      if (!enabled) return;
      const ctx = ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;

      const tone = (
        freq: number,
        startOffset: number,
        duration: number,
        type: OscillatorType = 'sine',
        gainPeak = 0.16
      ) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      switch (cue) {
        case 'countdown_start':
        case 'countdown_tick':
          tone(740, 0, 0.09, 'triangle', 0.14);
          break;
        case 'bidding_start':
          tone(220, 0, 0.55, 'sawtooth', 0.11);
          tone(440, 0, 0.65, 'triangle', 0.16);
          tone(659.25, 0.03, 0.6, 'sine', 0.1);
          break;
        case 'reveal_suspense':
          // Crisp low impact on FINISH
          tone(98, 0, 0.34, 'triangle', 0.22);
          tone(146.83, 0.02, 0.3, 'sine', 0.1);
          break;
        case 'reveal_drumroll': {
          // 2.5s accelerating heartbeat / timpani buildup before breathless silence
          const beats = [0, 0.55, 1.02, 1.42, 1.75, 2.02, 2.23, 2.4];
          beats.forEach((offset, idx) => {
            const baseFreq = 72 + idx * 6;
            const gain = 0.14 + idx * 0.014;
            tone(baseFreq, offset, 0.18, 'triangle', gain);
            tone(baseFreq * 1.5, offset + 0.02, 0.14, 'sine', gain * 0.45);
          });
          break;
        }
        case 'score_up':
          // Sparkling dual-octave golden bell chime
          tone(587.33, 0, 0.14, 'triangle', 0.14);
          tone(880, 0.08, 0.22, 'sine', 0.16);
          tone(1174.66, 0.16, 0.45, 'sine', 0.14);
          break;
        case 'round_end_winner':
          // Heavy auction gavel impact + regal ascending brass fanfare
          tone(98, 0, 0.26, 'triangle', 0.24);
          tone(146.83, 0.02, 0.35, 'sawtooth', 0.08);
          tone(293.66, 0.06, 0.55, 'triangle', 0.15);
          tone(369.99, 0.13, 0.65, 'triangle', 0.13);
          tone(440, 0.2, 0.78, 'sine', 0.16);
          tone(587.33, 0.27, 0.95, 'sine', 0.15);
          tone(880, 0.34, 0.85, 'sine', 0.09);
          break;
        case 'round_end_nobid':
          tone(185, 0, 0.35, 'triangle', 0.15);
          tone(155.56, 0.14, 0.45, 'sine', 0.12);
          break;
        case 'game_over':
          tone(196, 0, 0.8, 'triangle', 0.16);
          tone(293.66, 0.12, 0.85, 'triangle', 0.14);
          tone(392, 0.24, 1.0, 'sine', 0.16);
          tone(493.88, 0.36, 1.2, 'sine', 0.13);
          break;
        case 'button_press':
          tone(320, 0, 0.04, 'sine', 0.06);
          break;
        case 'button_release':
          tone(240, 0, 0.05, 'sine', 0.05);
          break;
      }
    },
    [enabled, ensureContext]
  );

  return { enabled, setEnabled, play };
}
