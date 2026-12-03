import { NextResponse } from "next/server";
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentConfig,
} from "@google/genai";
import type {
  CoachAdvice,
  CoachDirection,
  CoachRequestBody,
} from "@/types/coach";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

const VALID_DIRECTIONS: readonly CoachDirection[] = [
  "su",
  "giu",
  "sinistra",
  "destra",
  "avvicinati",
  "allontanati",
  "fermo",
  "scatta",
];

const SYSTEM_PROMPT =
  'Sei un fotografo professionista conciso. Analizza ciò che è inquadrato e suggerisci in italiano lo scatto migliore possibile qui (soggetto, luce, angolazione, composizione). Rispondi SOLO in JSON valido con questo schema: { "idea": "max 6 parole sul tipo di scatto", "azione": "max 8 parole su come muoversi ora", "direzione": "su|giu|sinistra|destra|avvicinati|allontanati|fermo|scatta", "voto": 1-10 }. Se lo scatto è già ottimo (voto >= 8), metti direzione "scatta" e azione "Ottima inquadratura, scatta ora!". Evita di ripetere identicamente il consiglio precedente.';

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as {
    status?: number;
    code?: number;
    message?: string;
    error?: { code?: number; status?: string; message?: string };
  };
  if (e.status === 429 || e.code === 429 || e.error?.code === 429) return true;
  if (e.error?.status === "RESOURCE_EXHAUSTED") return true;
  const msg = `${e.message ?? ""} ${e.error?.message ?? ""}`.toLowerCase();
  return (
    msg.includes("429") ||
    msg.includes("resource_exhausted") ||
    msg.includes("quota") ||
    msg.includes("rate limit")
  );
}

function isThinkingUnsupportedError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: number; message?: string };
  const msg = (e.message ?? "").toLowerCase();
  return (
    e.status === 400 ||
    msg.includes("invalid_argument") ||
    msg.includes("thinking")
  );
}

function getThinkingConfig(
  model: string
): GenerateContentConfig["thinkingConfig"] | undefined {
  const m = model.toLowerCase();
  if (m.includes("2.5")) {
    return { thinkingBudget: 0 };
  }
  if (m.includes("3.")) {
    return { thinkingLevel: ThinkingLevel.MINIMAL };
  }
  return undefined;
}

function normalizeDirection(raw: unknown, voto: number): CoachDirection {
  if (voto >= 8) return "scatta";
  if (typeof raw !== "string") return "fermo";
  const cleaned = raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (VALID_DIRECTIONS.includes(cleaned as CoachDirection)) {
    return cleaned as CoachDirection;
  }
  return "fermo";
}

function parseAdvice(rawText: string): CoachAdvice {
  const trimmed = rawText
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/, "");

  const parsed = JSON.parse(trimmed) as Partial<Record<keyof CoachAdvice, unknown>>;

  const numericVoto = Number(parsed.voto);
  const voto = Number.isFinite(numericVoto)
    ? Math.min(10, Math.max(1, Math.round(numericVoto)))
    : 5;

  const direzione = normalizeDirection(parsed.direzione, voto);

  const idea =
    typeof parsed.idea === "string" && parsed.idea.trim().length > 0
      ? parsed.idea.trim()
      : "Composizione bilanciata";

  const azione =
    voto >= 8
      ? "Ottima inquadratura, scatta ora!"
      : typeof parsed.azione === "string" && parsed.azione.trim().length > 0
        ? parsed.azione.trim()
        : "Stabilizza e regola l'inquadratura";

  return { idea, azione, direzione, voto };
}

export async function POST(request: Request) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY non configurata sul server." },
      { status: 500 }
    );
  }

  let body: CoachRequestBody;
  try {
    body = (await request.json()) as CoachRequestBody;
  } catch {
    return NextResponse.json(
      { error: "Body JSON non valido." },
      { status: 400 }
    );
  }

  if (!body.imageBase64 || typeof body.imageBase64 !== "string") {
    return NextResponse.json(
      { error: "Campo imageBase64 mancante." },
      { status: 400 }
    );
  }

  const base64Data = body.imageBase64.replace(
    /^data:image\/[a-zA-Z0-9.+-]+;base64,/,
    ""
  );

  if (base64Data.length < 32) {
    return NextResponse.json(
      { error: "Immagine base64 non valida." },
      { status: 400 }
    );
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const ai = new GoogleGenAI({ apiKey });

  const previousPromptPart = body.previousAdvice
    ? `Consiglio precedente (non ripeterlo identicamente): ${JSON.stringify(body.previousAdvice)}.`
    : "Nessun consiglio precedente.";

  const userPrompt = `Analizza questa inquadratura in tempo reale e guida il fotografo allo scatto migliore. ${previousPromptPart}`;

  const baseConfig: GenerateContentConfig = {
    systemInstruction: SYSTEM_PROMPT,
    temperature: 0.2,
    maxOutputTokens: 120,
    responseMimeType: "application/json",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        idea: {
          type: Type.STRING,
          description: "Massimo 6 parole sul tipo di scatto consigliato",
        },
        azione: {
          type: Type.STRING,
          description: "Massimo 8 parole su come muoversi ora",
        },
        direzione: {
          type: Type.STRING,
          enum: [...VALID_DIRECTIONS],
        },
        voto: {
          type: Type.INTEGER,
          description: "Voto da 1 a 10 della composizione attuale",
        },
      },
      required: ["idea", "azione", "direzione", "voto"],
    },
  };

  const contents = [
    {
      role: "user",
      parts: [
        { text: userPrompt },
        {
          inlineData: {
            mimeType: "image/jpeg",
            data: base64Data,
          },
        },
      ],
    },
  ];

  const thinkingConfig = getThinkingConfig(model);

  const callModel = async (includeThinkingConfig: boolean) => {
    const config: GenerateContentConfig =
      includeThinkingConfig && thinkingConfig
        ? { ...baseConfig, thinkingConfig }
        : baseConfig;

    return ai.models.generateContent({
      model,
      contents,
      config,
    });
  };

  try {
    let response;
    try {
      response = await callModel(Boolean(thinkingConfig));
    } catch (innerErr) {
      if (thinkingConfig && isThinkingUnsupportedError(innerErr)) {
        response = await callModel(false);
      } else {
        throw innerErr;
      }
    }

    const text = response.text;
    if (!text) {
      return NextResponse.json(
        { error: "Risposta vuota dal modello Gemini." },
        { status: 502 }
      );
    }

    const advice = parseAdvice(text);
    return NextResponse.json(advice);
  } catch (err) {
    if (isRateLimitError(err)) {
      return NextResponse.json({ rateLimited: true }, { status: 200 });
    }

    console.error("[/api/coach] Errore Gemini:", err);
    return NextResponse.json(
      { error: "Errore durante l'analisi del frame." },
      { status: 500 }
    );
  }
}
