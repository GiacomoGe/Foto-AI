"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Grid3x3,
  Loader2,
  Share2,
  Sparkles,
  Volume2,
  VolumeX,
  AlertCircle,
} from "lucide-react";
import { DirectionBadge, getScoreStyles } from "@/components/DirectionBadge";
import {
  captureFullResJpegBlob,
  captureResizedJpegBase64,
  computeMAD,
  extractGrayscale64,
  MOTION_PIXEL_COUNT,
} from "@/lib/frameAnalysis";
import {
  speakItalian,
  stopSpeech,
  unlockSpeechSynthesis,
} from "@/lib/speech";
import type { CoachAdvice, CoachApiResponse } from "@/types/coach";

type CoachMode = "auto" | "manual";
type AutoStatus = "moving" | "stabilizing" | "ready" | "analyzing" | "cooldown";

const SAMPLE_INTERVAL_MS = 150;
const STABILITY_MAD_THRESHOLD = 8;
const STABILITY_DURATION_MS = 700;
const SCENE_CHANGE_MAD_THRESHOLD = 14;
const NORMAL_COOLDOWN_MS = 3500;
const RATE_LIMIT_COOLDOWN_MS = 8000;

function formatPhotoFilename(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `photo-coach-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(
    now.getDate()
  )}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(
    now.getSeconds()
  )}.jpg`;
}

export default function PhotoCoachPage() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Canvas nascosti: 64x64 motion/MAD, max 512px per API, full-res per scatto
  const motionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullResCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Buffer e stato mutabile per il loop Smart Auto (senza allocazioni ripetute)
  const currGrayRef = useRef<Uint8Array>(new Uint8Array(MOTION_PIXEL_COUNT));
  const prevGrayRef = useRef<Uint8Array | null>(null);
  const lastAnalyzedGrayRef = useRef<Uint8Array | null>(null);
  const stableSinceRef = useRef<number | null>(null);
  const lastRequestTimeRef = useRef<number>(0);
  const cooldownMsRef = useRef<number>(NORMAL_COOLDOWN_MS);
  const inFlightRef = useRef<boolean>(false);

  // Ref sincronizzati con lo state React
  const adviceRef = useRef<CoachAdvice | null>(null);
  const audioEnabledRef = useRef<boolean>(true);
  const modeRef = useRef<CoachMode>("auto");

  // UI State
  const [started, setStarted] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [mode, setMode] = useState<CoachMode>("auto");
  const [showGrid, setShowGrid] = useState(true);
  const [audioEnabled, setAudioEnabled] = useState(true);

  const [advice, setAdvice] = useState<CoachAdvice | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [autoStatus, setAutoStatus] = useState<AutoStatus>("stabilizing");

  const [isFlashing, setIsFlashing] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [lastShot, setLastShot] = useState<{
    url: string;
    blob: Blob;
    filename: string;
  } | null>(null);

  useEffect(() => {
    adviceRef.current = advice;
  }, [advice]);

  useEffect(() => {
    audioEnabledRef.current = audioEnabled;
    if (!audioEnabled) {
      stopSpeech();
    }
  }, [audioEnabled]);

  useEffect(() => {
    modeRef.current = mode;
    stableSinceRef.current = null;
    prevGrayRef.current = null;
  }, [mode]);

  // Pulizia stream, audio e objectURL alla chiusura
  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) {
        stopSpeech();
        stableSinceRef.current = null;
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      stopSpeech();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (lastShot?.url) {
        URL.revokeObjectURL(lastShot.url);
      }
    };
  }, [lastShot]);

  const analyzeCurrentFrame = useCallback(
    async (graySnapshot?: Uint8Array | null) => {
      if (inFlightRef.current) return;

      const video = videoRef.current;
      const captureCanvas = captureCanvasRef.current;
      const motionCanvas = motionCanvasRef.current;
      if (!video || !captureCanvas) return;

      const imageBase64 = captureResizedJpegBase64(video, captureCanvas);
      if (!imageBase64) return;

      // Salva lo snapshot 64x64 del frame appena inviato per il confronto MAD futuro
      if (graySnapshot) {
        lastAnalyzedGrayRef.current = new Uint8Array(graySnapshot);
      } else if (motionCanvas) {
        const extracted = extractGrayscale64(video, motionCanvas);
        if (extracted) {
          lastAnalyzedGrayRef.current = extracted;
        }
      }

      inFlightRef.current = true;
      lastRequestTimeRef.current = Date.now();
      setIsAnalyzing(true);
      setApiError(null);
      if (modeRef.current === "auto") {
        setAutoStatus("analyzing");
      }

      try {
        const response = await fetch("/api/coach", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64,
            previousAdvice: adviceRef.current,
          }),
        });

        const data = (await response.json()) as CoachApiResponse;

        if ("rateLimited" in data || response.status === 429) {
          cooldownMsRef.current = RATE_LIMIT_COOLDOWN_MS;
          setRateLimited(true);
          setApiError(null);
          return;
        }

        if (!response.ok || "error" in data) {
          const message =
            "error" in data ? data.error : "Analisi momentaneamente non disponibile";
          setApiError(message);
          return;
        }

        // Risposta valida: ripristina il cooldown normale a 3.5s
        cooldownMsRef.current = NORMAL_COOLDOWN_MS;
        setRateLimited(false);
        setApiError(null);
        setAdvice(data);
        adviceRef.current = data;

        if (audioEnabledRef.current && data.azione) {
          speakItalian(data.azione);
        }
      } catch {
        setApiError("Connessione instabile, riprovo...");
      } finally {
        inFlightRef.current = false;
        setIsAnalyzing(false);
      }
    },
    []
  );

  // Loop di monitoraggio Auto (Smart) con canvas 64x64 + MAD
  useEffect(() => {
    if (!started || mode !== "auto") return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const motionCanvas = motionCanvasRef.current;
      if (!video || !motionCanvas || document.hidden) return;

      const currentGray = extractGrayscale64(
        video,
        motionCanvas,
        currGrayRef.current
      );
      if (!currentGray) return;

      const now = Date.now();

      // Primo frame di riferimento per il confronto consecutivo
      if (!prevGrayRef.current) {
        prevGrayRef.current = new Uint8Array(currentGray);
        stableSinceRef.current = now;
        setAutoStatus("stabilizing");
        return;
      }

      const consecutiveMad = computeMAD(currentGray, prevGrayRef.current);
      // Aggiorna frame precedente senza allocare nuova memoria
      prevGrayRef.current.set(currentGray);

      if (consecutiveMad < STABILITY_MAD_THRESHOLD) {
        if (stableSinceRef.current === null) {
          stableSinceRef.current = now;
        }
      } else {
        stableSinceRef.current = null;
        if (!inFlightRef.current) {
          setAutoStatus("moving");
        }
        return;
      }

      const stableMs = now - stableSinceRef.current;
      if (stableMs < STABILITY_DURATION_MS) {
        if (!inFlightRef.current) {
          setAutoStatus("stabilizing");
        }
        return;
      }

      if (inFlightRef.current) {
        setAutoStatus("analyzing");
        return;
      }

      const elapsedSinceLastCall = now - lastRequestTimeRef.current;
      if (elapsedSinceLastCall < cooldownMsRef.current) {
        setAutoStatus("cooldown");
        return;
      }

      const sceneChanged =
        lastAnalyzedGrayRef.current === null ||
        computeMAD(currentGray, lastAnalyzedGrayRef.current) >
          SCENE_CHANGE_MAD_THRESHOLD;

      if (!sceneChanged) {
        setAutoStatus("ready");
        return;
      }

      void analyzeCurrentFrame(currentGray);
    }, SAMPLE_INTERVAL_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, [started, mode, analyzeCurrentFrame]);

  const handleStartCoach = async () => {
    setCameraError(null);
    setStartingCamera(true);

    // Sblocca SpeechSynthesis su Safari iOS nel gesto utente sincrono
    unlockSpeechSynthesis();

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError(
        "Fotocamera non disponibile. Apri l'app da Safari iOS tramite HTTPS."
      );
      setStartingCamera(false);
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch {
        // Fallback universale per dispositivi con constraint più restrittivi
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
          },
          audio: false,
        });
      }

      streamRef.current = stream;

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
      }

      // Reset stato motion per iniziare puliti
      prevGrayRef.current = null;
      lastAnalyzedGrayRef.current = null;
      stableSinceRef.current = null;
      lastRequestTimeRef.current = 0;

      setStarted(true);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setCameraError(
          "Permesso fotocamera negato. Abilitalo nelle impostazioni di Safari e riprova."
        );
      } else if (name === "NotFoundError") {
        setCameraError("Nessuna fotocamera trovata su questo dispositivo.");
      } else {
        setCameraError(
          "Impossibile avviare la fotocamera. Verifica che non sia usata da un'altra app."
        );
      }
    } finally {
      setStartingCamera(false);
    }
  };

  const handleToggleAudio = () => {
    const next = !audioEnabled;
    if (next) {
      unlockSpeechSynthesis();
    } else {
      stopSpeech();
    }
    setAudioEnabled(next);
  };

  const handleManualAnalyze = () => {
    if (audioEnabled) {
      unlockSpeechSynthesis();
    }
    void analyzeCurrentFrame();
  };

  const handleCapturePhoto = async () => {
    const video = videoRef.current;
    const fullResCanvas = fullResCanvasRef.current;
    if (!video || !fullResCanvas) return;

    setIsFlashing(true);
    window.setTimeout(() => setIsFlashing(false), 260);
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      try {
        navigator.vibrate(15);
      } catch {
        // noop
      }
    }

    const blob = await captureFullResJpegBlob(video, fullResCanvas);
    if (!blob) return;

    const filename = formatPhotoFilename();
    const url = URL.createObjectURL(blob);

    setLastShot((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return { url, blob, filename };
    });

    // Salva il frame a piena risoluzione sul dispositivo
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setSavedToast(`Scatto salvato (${video.videoWidth}×${video.videoHeight})`);
    window.setTimeout(() => setSavedToast(null), 2600);
  };

  const handleShareLastShot = async () => {
    if (!lastShot) return;
    const file = new File([lastShot.blob], lastShot.filename, {
      type: "image/jpeg",
    });

    if (
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function" &&
      (!navigator.canShare || navigator.canShare({ files: [file] }))
    ) {
      try {
        await navigator.share({
          files: [file],
          title: "Scatto AI Photo Coach",
        });
        return;
      } catch {
        // L'utente ha annullato la condivisione
        return;
      }
    }

    // Fallback download
    const link = document.createElement("a");
    link.href = lastShot.url;
    link.download = lastShot.filename;
    link.click();
  };

  const isExcellentShot = (advice?.voto ?? 0) >= 8;
  const scoreStyle = advice ? getScoreStyles(advice.voto) : null;

  const statusText = (() => {
    if (isAnalyzing) return "Analizzo...";
    if (rateLimited) return "Rallentato · 8s";
    if (mode === "manual") return "Modalità manuale";
    switch (autoStatus) {
      case "moving":
        return "In movimento";
      case "stabilizing":
        return "Stabilizzo...";
      case "cooldown":
        return "In attesa";
      case "ready":
        return "Scena analizzata";
      default:
        return "Smart attivo";
    }
  })();

  return (
    <main className="relative h-[100dvh] w-full overflow-hidden bg-black text-white">
      {/* Feed video fotocamera posteriore a tutto schermo */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className="h-full w-full object-cover"
      />

      {/* Canvas nascosti per MAD 64x64, compressione 512px e scatto full-res */}
      <canvas ref={motionCanvasRef} className="hidden" aria-hidden="true" />
      <canvas ref={captureCanvasRef} className="hidden" aria-hidden="true" />
      <canvas ref={fullResCanvasRef} className="hidden" aria-hidden="true" />

      {/* Griglia regola dei terzi opzionale */}
      {started && showGrid && (
        <div
          className="pointer-events-none absolute inset-0 z-10"
          aria-hidden="true"
        >
          <div className="absolute left-1/3 top-0 h-full w-px bg-white/30 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
          <div className="absolute left-2/3 top-0 h-full w-px bg-white/30 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
          <div className="absolute top-1/3 left-0 h-px w-full bg-white/30 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
          <div className="absolute top-2/3 left-0 h-px w-full bg-white/30 shadow-[0_0_2px_rgba(0,0,0,0.65)]" />
        </div>
      )}

      {/* Bordo verde sul mirino quando voto >= 8 */}
      {started && isExcellentShot && (
        <div
          className="pointer-events-none absolute inset-0 z-20 ring-4 ring-inset ring-emerald-400 shadow-[inset_0_0_40px_rgba(16,185,129,0.45)] animate-viewfinder-ready"
          aria-hidden="true"
        />
      )}

      {/* Flash di scatto */}
      {isFlashing && (
        <div
          className="pointer-events-none absolute inset-0 z-40 bg-white animate-shutter-flash"
          aria-hidden="true"
        />
      )}

      {/* HUD minimale in sovrimpressione (attivo dopo Avvia Coach) */}
      {started && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col justify-between">
          {/* Barra superiore: toggle Auto/Manuale + griglia + audio */}
          <header className="pointer-events-auto flex items-center justify-between gap-2 px-4 pt-[max(0.85rem,env(safe-area-inset-top))]">
            {/* Toggle Auto (Smart) / Manuale */}
            <div
              className="flex items-center rounded-full border border-white/15 bg-black/50 p-1 backdrop-blur-md"
              role="group"
              aria-label="Modalità analisi"
            >
              <button
                type="button"
                onClick={() => setMode("auto")}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  mode === "auto"
                    ? "bg-white text-black shadow-sm"
                    : "text-white/80 hover:text-white"
                }`}
              >
                Auto (Smart)
              </button>
              <button
                type="button"
                onClick={() => setMode("manual")}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  mode === "manual"
                    ? "bg-white text-black shadow-sm"
                    : "text-white/80 hover:text-white"
                }`}
              >
                Manuale
              </button>
            </div>

            {/* Controlli rapidi: Griglia & Audio */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowGrid((g) => !g)}
                aria-label={
                  showGrid
                    ? "Nascondi griglia regola dei terzi"
                    : "Mostra griglia regola dei terzi"
                }
                aria-pressed={showGrid}
                className={`flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                  showGrid
                    ? "border-white/40 bg-white/20 text-white"
                    : "border-white/15 bg-black/50 text-white/60"
                }`}
              >
                <Grid3x3 className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={handleToggleAudio}
                aria-label={
                  audioEnabled ? "Disattiva guida vocale" : "Attiva guida vocale"
                }
                aria-pressed={audioEnabled}
                className={`flex h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold backdrop-blur-md transition-colors ${
                  audioEnabled
                    ? "border-emerald-400/50 bg-emerald-500/25 text-emerald-100"
                    : "border-white/15 bg-black/50 text-white/60"
                }`}
              >
                {audioEnabled ? (
                  <>
                    <Volume2 className="h-4 w-4" />
                    <span>ON</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="h-4 w-4" />
                    <span>OFF</span>
                  </>
                )}
              </button>
            </div>
          </header>

          {/* Pill di stato discreta + toast salvataggio */}
          <div className="flex flex-col items-center gap-2 px-4">
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/45 px-3 py-1 text-[11px] font-medium text-white/85 backdrop-blur-md">
              <span
                className={`h-2 w-2 rounded-full ${
                  isAnalyzing
                    ? "bg-sky-400 animate-pulse"
                    : rateLimited
                      ? "bg-amber-400"
                      : autoStatus === "moving" && mode === "auto"
                        ? "bg-zinc-400"
                        : "bg-emerald-400"
                }`}
              />
              <span>{statusText}</span>
            </div>

            {apiError && (
              <div className="flex items-center gap-1.5 rounded-full border border-red-400/35 bg-red-950/70 px-3 py-1 text-xs text-red-100 backdrop-blur-md">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{apiError}</span>
              </div>
            )}

            {savedToast && (
              <div className="rounded-full border border-emerald-400/40 bg-emerald-950/80 px-3.5 py-1 text-xs font-medium text-emerald-100 backdrop-blur-md">
                {savedToast}
              </div>
            )}
          </div>

          {/* Zona inferiore: Card consiglio AI + Controlli scatto */}
          <footer className="pointer-events-auto flex flex-col gap-3 px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            {/* Card HUD Coach */}
            <section
              aria-live="polite"
              className={`rounded-3xl border px-4 py-3.5 backdrop-blur-lg transition-all ${
                isExcellentShot
                  ? "border-emerald-400/60 bg-emerald-950/55 shadow-[0_8px_32px_rgba(16,185,129,0.25)]"
                  : "border-white/15 bg-black/55 shadow-[0_8px_32px_rgba(0,0,0,0.45)]"
              }`}
            >
              {advice ? (
                <div className="flex items-center gap-3">
                  {/* Icona direzione */}
                  <DirectionBadge direction={advice.direzione} />

                  {/* Testi idea + azione */}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold uppercase tracking-wider text-white/70">
                      {advice.idea}
                    </p>
                    <p className="mt-0.5 text-[15px] font-semibold leading-snug text-white">
                      {advice.azione}
                    </p>
                  </div>

                  {/* Badge voto 1-10 */}
                  {scoreStyle && (
                    <div
                      className={`flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-2xl border shadow-lg ${scoreStyle.badgeClass}`}
                      aria-label={`Voto composizione ${advice.voto} su 10`}
                    >
                      <span className="text-lg font-extrabold leading-none">
                        {advice.voto}
                      </span>
                      <span className="text-[9px] font-bold uppercase opacity-80">
                        /10
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 py-1">
                  <div className="flex items-center gap-2.5 text-sm text-white/85">
                    {isAnalyzing ? (
                      <Loader2 className="h-5 w-5 animate-spin text-sky-300 shrink-0" />
                    ) : (
                      <Sparkles className="h-5 w-5 text-emerald-300 shrink-0" />
                    )}
                    <span>
                      {isAnalyzing
                        ? "Sto analizzando l'inquadratura..."
                        : mode === "auto"
                          ? "Inquadra e tieni fermo un attimo: il coach ti guiderà."
                          : 'Premi "Analizza" per ricevere un consiglio di scatto.'}
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* Dock inferiore: anteprima ultimo scatto | pulsante scatto | pulsante Analizza (in Manuale) */}
            <div className="grid grid-cols-3 items-center pt-1">
              {/* Sinistra: miniatura ultimo scatto + condividi/salva in Foto su iOS */}
              <div className="flex justify-start">
                {lastShot ? (
                  <button
                    type="button"
                    onClick={handleShareLastShot}
                    className="group relative h-12 w-12 overflow-hidden rounded-xl border-2 border-white/70 bg-black/50 shadow-md active:scale-95 transition-transform"
                    aria-label="Condividi o salva l'ultimo scatto nelle Foto"
                    title="Condividi / Salva in Foto"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={lastShot.url}
                      alt="Ultimo scatto"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 group-active:opacity-100 transition-opacity">
                      <Share2 className="h-4 w-4 text-white" />
                    </span>
                  </button>
                ) : (
                  <div className="h-12 w-12" />
                )}
              </div>

              {/* Centro: Pulsante di scatto a piena risoluzione */}
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={handleCapturePhoto}
                  aria-label="Scatta foto a piena risoluzione"
                  className={`relative flex h-[74px] w-[74px] items-center justify-center rounded-full border-4 transition-transform active:scale-90 ${
                    isExcellentShot
                      ? "border-emerald-400 shadow-[0_0_24px_rgba(16,185,129,0.75)]"
                      : "border-white/95 shadow-lg"
                  }`}
                >
                  <span
                    className={`h-[58px] w-[58px] rounded-full transition-colors ${
                      isExcellentShot ? "bg-emerald-400" : "bg-white"
                    }`}
                  />
                </button>
              </div>

              {/* Destra: Pulsante Analizza in modalità Manuale */}
              <div className="flex justify-end">
                {mode === "manual" ? (
                  <button
                    type="button"
                    onClick={handleManualAnalyze}
                    disabled={isAnalyzing}
                    className="flex h-12 items-center gap-1.5 rounded-full border border-white/25 bg-white/90 px-4 text-xs font-bold text-black shadow-md transition active:scale-95 disabled:opacity-50"
                  >
                    {isAnalyzing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    <span>Analizza</span>
                  </button>
                ) : (
                  <div className="h-12 w-12" />
                )}
              </div>
            </div>
          </footer>
        </div>
      )}

      {/* Overlay iniziale: "Avvia Coach" */}
      {!started && (
        <div className="absolute inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-b from-black/95 via-zinc-950/95 to-black px-6 text-center">
          <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-3xl border border-emerald-400/40 bg-emerald-500/15 shadow-[0_0_40px_rgba(16,185,129,0.25)]">
            <Camera className="h-10 w-10 text-emerald-400" />
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-white">
            AI Photo Coach
          </h1>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-zinc-400">
            Inquadra la scena: il fotografo AI valuta luce, composizione e
            angolazione in tempo reale guidandoti anche a voce.
          </p>

          {cameraError && (
            <div className="mt-5 flex max-w-xs items-start gap-2 rounded-2xl border border-red-500/40 bg-red-950/60 px-4 py-3 text-left text-xs text-red-100">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{cameraError}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleStartCoach}
            disabled={startingCamera}
            className="mt-8 flex w-full max-w-[260px] items-center justify-center gap-2.5 rounded-full bg-white px-7 py-4 text-base font-bold text-black shadow-[0_10px_30px_rgba(255,255,255,0.2)] transition active:scale-95 disabled:opacity-60"
          >
            {startingCamera ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Avvio fotocamera...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-5 w-5" />
                <span>Avvia Coach</span>
              </>
            )}
          </button>

          <p className="mt-5 text-[11px] text-zinc-500">
            Richiede permesso fotocamera · Ottimizzata per Safari iOS (PWA)
          </p>
        </div>
      )}
    </main>
  );
}
