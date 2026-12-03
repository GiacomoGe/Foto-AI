export type CoachDirection =
  | "su"
  | "giu"
  | "sinistra"
  | "destra"
  | "avvicinati"
  | "allontanati"
  | "fermo"
  | "scatta";

export interface CoachAdvice {
  idea: string;
  azione: string;
  direzione: CoachDirection;
  voto: number;
}

export interface CoachRequestBody {
  imageBase64: string;
  previousAdvice?: CoachAdvice | null;
}

export type CoachApiResponse =
  | CoachAdvice
  | { rateLimited: true }
  | { error: string };
