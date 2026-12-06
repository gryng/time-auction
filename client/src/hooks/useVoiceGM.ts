import { useCallback, useEffect, useRef, useState } from 'react';

export interface SpeakOptions {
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
  'female',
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

  // Next best: any voice that doesn't match known female names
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

export function useVoiceGM(defaultEnabled: boolean) {
  const supported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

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
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!supported) return;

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
  }, [supported]);

  // Update active English voice if user manually selects one in MENU
  useEffect(() => {
    if (!selectedEnVoiceURI || enVoices.length === 0) return;
    const found = enVoices.find((v) => v.voiceURI === selectedEnVoiceURI);
    if (found) {
      const isKnownMale = EN_MALE_KEYWORDS.some((kw) => found.name.toLowerCase().includes(kw));
      enVoiceRef.current = { voice: found, isKnownMale };
    }
  }, [selectedEnVoiceURI, enVoices]);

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
      const { lang = 'en-US', interrupt = true, rate = 0.94, maxWaitMs = 5000 } = options;
      const picked = lang === 'ja-JP' ? jaVoiceRef.current : enVoiceRef.current;
      // Known male voices sound authoritative around 0.82; fallback voices get pitched deep (0.6)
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
    enVoices,
    selectedEnVoiceURI,
    setSelectedEnVoiceURI,
    speak,
    stop,
  };
}
