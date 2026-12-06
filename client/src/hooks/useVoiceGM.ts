import { useCallback, useEffect, useRef, useState } from 'react';

interface SpeakOptions {
  interrupt?: boolean;
  rate?: number;
  pitch?: number;
}

function pickJapaneseVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const jaVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('ja'));
  if (jaVoices.length === 0) return null;

  // Prefer deeper / natural Japanese voices when available
  const preferredKeywords = ['otoya', 'hattori', 'keita', 'google 日本語', 'nanami', 'kyoko', 'o-ren'];
  for (const kw of preferredKeywords) {
    const found = jaVoices.find((v) => v.name.toLowerCase().includes(kw));
    if (found) return found;
  }
  return jaVoices[0];
}

export function useVoiceGM(defaultEnabled: boolean) {
  const supported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const [enabled, setEnabled] = useState(defaultEnabled);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  useEffect(() => {
    if (!supported) return;

    const loadVoices = () => {
      const voices = window.speechSynthesis.getVoices();
      voiceRef.current = pickJapaneseVoice(voices);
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
    (text: string, options: SpeakOptions = {}) => {
      if (!supported || !enabledRef.current || !text.trim()) return;
      const { interrupt = true, rate = 0.96, pitch = 0.84 } = options;

      try {
        if (interrupt) {
          window.speechSynthesis.cancel();
        }
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'ja-JP';
        utterance.rate = rate;
        utterance.pitch = pitch;
        utterance.volume = 1;
        if (voiceRef.current) {
          utterance.voice = voiceRef.current;
        }
        window.speechSynthesis.speak(utterance);
      } catch {
        // ignore synthesis errors
      }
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
