"use client";

let cachedItalianVoice: SpeechSynthesisVoice | null = null;

function pickItalianVoice(): SpeechSynthesisVoice | null {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return cachedItalianVoice;

  const exactIt = voices.find((v) => v.lang.toLowerCase() === "it-it");
  const anyIt = voices.find((v) => v.lang.toLowerCase().startsWith("it"));
  cachedItalianVoice = exactIt ?? anyIt ?? null;
  return cachedItalianVoice;
}

/**
 * Da chiamare direttamente in un gesto utente (onClick) per sbloccare SpeechSynthesis su Safari iOS.
 */
export function unlockSpeechSynthesis(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }

  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    pickItalianVoice();
    if ("onvoiceschanged" in synth) {
      synth.onvoiceschanged = () => {
        pickItalianVoice();
      };
    }

    const utterance = new SpeechSynthesisUtterance(" ");
    utterance.lang = "it-IT";
    utterance.volume = 0;
    utterance.rate = 1;
    synth.speak(utterance);
  } catch {
    // Alcuni browser limitano SpeechSynthesis in contesti ristretti
  }
}

export function stopSpeech(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
  } catch {
    // noop
  }
}

export function speakItalian(text: string): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }
  const trimmed = text.trim();
  if (!trimmed) return;

  try {
    const synth = window.speechSynthesis;
    // Evita di accodare frasi vecchie
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(trimmed);
    utterance.lang = "it-IT";
    utterance.rate = 1.05;
    utterance.pitch = 1;

    const voice = pickItalianVoice();
    if (voice) {
      utterance.voice = voice;
    }

    synth.speak(utterance);
  } catch {
    // noop
  }
}
