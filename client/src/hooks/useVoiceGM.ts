import { useCallback, useEffect, useRef, useState } from 'react';

export type VoiceClipId =
  | 'welcome_round1'
  | 'round_start'
  | 'round_double'
  | 'round_triple'
  | 'final_round'
  | 'final_round_double'
  | 'final_round_triple'
  | 'auction_start'
  | 'finish'
  | 'winner'
  | 'tie'
  | 'no_bids'
  | 'game_over'
  | 'test_voice'
  | 'cd_10'
  | 'cd_9'
  | 'cd_8'
  | 'cd_7'
  | 'cd_6'
  | 'cd_5'
  | 'cd_4'
  | 'cd_3'
  | 'cd_2'
  | 'cd_1';

export interface SpeakOptions {
  /** Pre-generated AI voice MP3 clip in ./voices/<clip>.mp3 (falls back to speechSynthesis if unavailable) */
  clip?: VoiceClipId;
  lang?: 'en-US' | 'ja-JP';
  interrupt?: boolean;
  rate?: number;
  pitch?: number;
  maxWaitMs?: number;
}

const EN_MALE_KEYWORDS = [
  'daniel',
  'arthur',
  'oliver',
  'aaron',
  'alex',
  'fred',
  'gordon',
  'ralph',
  'google uk english male',
  'david',
  'george',
  'mark',
  'ryan',
  'guy',
  'christopher',
  'eric',
  'andrew',
  'brian',
  'male',
];

const JA_MALE_KEYWORDS = [
  'otoya',
  'hattori',
  'keita',
  'ichiro',
  'naoki',
  'takumi',
  'daichi',
  'male',
  '男',
];

// Exclude clearly female default voice names when hunting for a male voice
const FEMALE_KEYWORDS = [
  'samantha',
  'victoria',
  'karen',
  'moira',
  'tessa',
  'fiona',
  'veena',
  'zira',
  'hazel',
  'susan',
  'aria',
  'jenny',
  'female',
  'kyoko',
  'o-ren',
  'haruka',
  'ayumi',
  'sayaka',
  'nanami',
  '女',
];

function pickMaleVoice(
  voices: SpeechSynthesisVoice[],
  langPrefix: 'en' | 'ja',
  maleKeywords: string[]
): { voice: SpeechSynthesisVoice | null; isKnownMale: boolean } {
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix));
  if (matching.length === 0) return { voice: null, isKnownMale: false };

  for (const kw of maleKeywords) {
    const found = matching.find((v) => v.name.toLowerCase().includes(kw));
    if (found) return { voice: found, isKnownMale: true };
  }

  const nonFemale = matching.find(
    (v) => !FEMALE_KEYWORDS.some((f) => v.name.toLowerCase().includes(f))
  );
  if (nonFemale) return { voice: nonFemale, isKnownMale: false };

  return { voice: matching[0], isKnownMale: false };
}

export const ENGLISH_COUNTDOWN: Record<number, string> = {
  10: 'Ten',
  9: 'Nine',
  8: 'Eight',
  7: 'Seven',
  6: 'Six',
  5: 'Five',
  4: 'Four',
  3: 'Three',
  2: 'Two',
  1: 'One',
};

export function getCountdownClip(sec: number): VoiceClipId | undefined {
  if (sec >= 1 && sec <= 10) {
    return `cd_${sec}` as VoiceClipId;
  }
  return undefined;
}

/**
 * Hybrid Game Master voice engine inspired by remove-one:
 * - Plays pre-generated neural AI male voice clips (`./voices/<clip>.mp3`) for all scripted GM lines.
 * - Seamlessly falls back to Web Speech Synthesis for dynamic player names (or if an MP3 clip fails).
 */
export function useVoiceGM(defaultEnabled: boolean) {
  const speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';
  const audioSupported = typeof window !== 'undefined' && typeof Audio !== 'undefined';
  const supported = audioSupported || speechSupported;

  const [enabled, setEnabled] = useState(defaultEnabled);
  const [enVoices, setEnVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedEnVoiceURI, setSelectedEnVoiceURI] = useState<string>('');

  const enVoiceRef = useRef<{ voice: SpeechSynthesisVoice | null; isKnownMale: boolean }>({
    voice: null,
    isKnownMale: false,
  });
  const jaVoiceRef = useRef<{ voice: SpeechSynthesisVoice | null; isKnownMale: boolean }>({
    voice: null,
    isKnownMale: false,
  });
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const sharedAudioRef = useRef<HTMLAudioElement | null>(null);
  const activePlayTokenRef = useRef<number>(0);
  const missingClipsRef = useRef<Set<VoiceClipId>>(new Set());
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!speechSupported) return;

    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      const englishList = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
      setEnVoices(englishList);

      const bestEn = pickMaleVoice(voices, 'en', EN_MALE_KEYWORDS);
      enVoiceRef.current = bestEn;
      jaVoiceRef.current = pickMaleVoice(voices, 'ja', JA_MALE_KEYWORDS);

      if (bestEn.voice) {
        setSelectedEnVoiceURI((prev) => prev || bestEn.voice!.voiceURI);
      }
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [speechSupported]);

  useEffect(() => {
    if (!selectedEnVoiceURI || enVoices.length === 0) return;
    const found = enVoices.find((v) => v.voiceURI === selectedEnVoiceURI);
    if (found) {
      const isKnownMale = EN_MALE_KEYWORDS.some((kw) => found.name.toLowerCase().includes(kw));
      enVoiceRef.current = { voice: found, isKnownMale };
    }
  }, [selectedEnVoiceURI, enVoices]);

  // Unlock iOS Safari / mobile HTMLAudioElement & speechSynthesis on first user interaction
  useEffect(() => {
    if (!supported) return;
    const unlock = () => {
      if (audioSupported) {
        try {
          const audio = sharedAudioRef.current ?? new Audio();
          sharedAudioRef.current = audio;
          // 1-sample silent WAV data URI unlocks HTMLAudioElement for future async .play() on iOS Safari
          audio.src =
            'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
          audio.volume = 0;
          const p = audio.play();
          if (p) {
            p.then(() => {
              audio.pause();
              audio.volume = 0.96;
            }).catch(() => {});
          }
        } catch {
          // ignore
        }
      }
      if (speechSupported) {
        try {
          const u = new SpeechSynthesisUtterance('');
          u.volume = 0;
          window.speechSynthesis.speak(u);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, [supported, audioSupported, speechSupported]);

  const stop = useCallback(() => {
    activePlayTokenRef.current += 1;
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.currentTime = 0;
      } catch {
        // ignore
      }
      currentAudioRef.current = null;
    }
    if (speechSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }, [speechSupported]);

  const speakWithSynthesis = useCallback(
    (text: string, options: SpeakOptions = {}): Promise<void> => {
      if (!speechSupported || !enabledRef.current || !text.trim()) {
        return Promise.resolve();
      }
      const { lang = 'en-US', interrupt = true, rate = 0.94, maxWaitMs = 5000 } = options;
      const picked = lang === 'ja-JP' ? jaVoiceRef.current : enVoiceRef.current;
      const defaultPitch = picked.isKnownMale ? 0.82 : 0.6;
      const pitch = options.pitch ?? defaultPitch;

      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(guardTimer);
          resolve();
        };

        const guardTimer = setTimeout(finish, maxWaitMs);

        try {
          if (interrupt) {
            window.speechSynthesis.cancel();
          }
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = picked.voice?.lang || lang;
          utterance.rate = rate;
          utterance.pitch = pitch;
          utterance.volume = 1;
          if (picked.voice) {
            utterance.voice = picked.voice;
          }
          utterance.onend = finish;
          utterance.onerror = finish;
          window.speechSynthesis.speak(utterance);
        } catch {
          finish();
        }
      });
    },
    [speechSupported]
  );

  const speak = useCallback(
    (text: string, options: SpeakOptions = {}): Promise<void> => {
      if (!supported || !enabledRef.current) {
        return Promise.resolve();
      }

      const { clip, interrupt = true, maxWaitMs = 5500 } = options;

      // Prefer pre-generated AI neural voice clip when available
      if (clip && audioSupported && !missingClipsRef.current.has(clip)) {
        if (interrupt) {
          stop();
        }

        const token = ++activePlayTokenRef.current;
        return new Promise((resolve) => {
          let done = false;
          const audio = sharedAudioRef.current ?? new Audio();
          sharedAudioRef.current = audio;
          audio.volume = 0.96;
          currentAudioRef.current = audio;

          const cleanupListeners = () => {
            audio.onended = null;
            audio.onerror = null;
          };

          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(guardTimer);
            if (activePlayTokenRef.current === token) {
              cleanupListeners();
              if (currentAudioRef.current === audio) {
                currentAudioRef.current = null;
              }
            }
            resolve();
          };

          const fallbackToSpeech = () => {
            if (done) return;
            done = true;
            clearTimeout(guardTimer);
            if (activePlayTokenRef.current !== token) {
              resolve();
              return;
            }
            cleanupListeners();
            if (currentAudioRef.current === audio) {
              currentAudioRef.current = null;
            }
            speakWithSynthesis(text, options).then(resolve);
          };

          const guardTimer = setTimeout(finish, maxWaitMs);

          audio.onended = finish;
          audio.onerror = () => {
            if (activePlayTokenRef.current !== token) {
              finish();
              return;
            }
            missingClipsRef.current.add(clip);
            fallbackToSpeech();
          };

          try {
            audio.pause();
            audio.src = `./voices/${clip}.mp3`;
            audio.currentTime = 0;
            const playPromise = audio.play();
            if (playPromise) {
              playPromise.catch(() => {
                fallbackToSpeech();
              });
            }
          } catch {
            fallbackToSpeech();
          }
        });
      }

      if (interrupt && currentAudioRef.current) {
        stop();
      }
      return speakWithSynthesis(text, options);
    },
    [supported, audioSupported, stop, speakWithSynthesis]
  );

  useEffect(() => {
    if (!enabled) {
      stop();
    }
  }, [enabled, stop]);

  return {
    supported,
    enabled,
    setEnabled,
    enVoices,
    selectedEnVoiceURI,
    setSelectedEnVoiceURI,
    speak,
    stop,
  };
}
