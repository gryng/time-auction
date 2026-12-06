import { useCallback, useEffect, useRef, useState } from 'react';

export interface SpeakOptions {
  lang?: 'ja-JP' | 'en-US';
  interrupt?: boolean;
  rate?: number;
  pitch?: number;
  maxWaitMs?: number;
}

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

const EN_MALE_KEYWORDS = [
  'daniel',
  'arthur',
  'oliver',
  'aaron',
  'alex',
  'google uk english male',
  'david',
  'george',
  'ryan',
  'guy',
  'christopher',
  'male',
];

function pickVoice(
  voices: SpeechSynthesisVoice[],
  langPrefix: 'ja' | 'en',
  maleKeywords: string[]
): { voice: SpeechSynthesisVoice | null; isKnownMale: boolean } {
  const matching = voices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix));
  if (matching.length === 0) return { voice: null, isKnownMale: false };

  for (const kw of maleKeywords) {
    const found = matching.find((v) => v.name.toLowerCase().includes(kw));
    if (found) return { voice: found, isKnownMale: true };
  }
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

export function useVoiceGM(defaultEnabled: boolean) {
  const supported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const [enabled, setEnabled] = useState(defaultEnabled);
  const jaVoiceRef = useRef<{ voice: SpeechSynthesisVoice | null; isKnownMale: boolean }>({
    voice: null,
    isKnownMale: false,
  });
  const enVoiceRef = useRef<{ voice: SpeechSynthesisVoice | null; isKnownMale: boolean }>({
    voice: null,
    isKnownMale: false,
  });
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!supported) return;

    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      jaVoiceRef.current = pickVoice(voices, 'ja', JA_MALE_KEYWORDS);
      enVoiceRef.current = pickVoice(voices, 'en', EN_MALE_KEYWORDS);
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [supported]);

  // Unlock iOS Safari / mobile speechSynthesis on first user interaction
  useEffect(() => {
    if (!supported) return;
    const unlock = () => {
      try {
        const u = new SpeechSynthesisUtterance('');
        u.volume = 0;
        window.speechSynthesis.speak(u);
      } catch {
        // ignore
      }
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, [supported]);

  const stop = useCallback(() => {
    if (!supported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }, [supported]);

  const speak = useCallback(
    (text: string, options: SpeakOptions = {}): Promise<void> => {
      if (!supported || !enabledRef.current || !text.trim()) {
        return Promise.resolve();
      }
      const { lang = 'ja-JP', interrupt = true, rate = 0.96, maxWaitMs = 5000 } = options;
      const picked = lang === 'en-US' ? enVoiceRef.current : jaVoiceRef.current;
      // If the OS only has a default/female voice, lower pitch further for a deeper GM tone
      const defaultPitch = picked.isKnownMale ? 0.86 : 0.7;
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
    [supported]
  );

  // Stop speaking immediately if disabled
  useEffect(() => {
    if (!enabled) {
      stop();
    }
  }, [enabled, stop]);

  return {
    supported,
    enabled,
    setEnabled,
    speak,
    stop,
  };
}
