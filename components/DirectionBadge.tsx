"use client";

import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  Crosshair,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { CoachDirection } from "@/types/coach";

interface DirectionMeta {
  label: string;
  accentClass: string;
  Icon: typeof ArrowUp;
}

const DIRECTION_MAP: Record<CoachDirection, DirectionMeta> = {
  su: {
    label: "Alza",
    accentClass: "bg-sky-500/25 text-sky-200 border-sky-400/40",
    Icon: ArrowUp,
  },
  giu: {
    label: "Abbassa",
    accentClass: "bg-sky-500/25 text-sky-200 border-sky-400/40",
    Icon: ArrowDown,
  },
  sinistra: {
    label: "Sinistra",
    accentClass: "bg-sky-500/25 text-sky-200 border-sky-400/40",
    Icon: ArrowLeft,
  },
  destra: {
    label: "Destra",
    accentClass: "bg-sky-500/25 text-sky-200 border-sky-400/40",
    Icon: ArrowRight,
  },
  avvicinati: {
    label: "Avvicinati",
    accentClass: "bg-amber-500/25 text-amber-200 border-amber-400/40",
    Icon: ZoomIn,
  },
  allontanati: {
    label: "Allontanati",
    accentClass: "bg-amber-500/25 text-amber-200 border-amber-400/40",
    Icon: ZoomOut,
  },
  fermo: {
    label: "Fermo",
    accentClass: "bg-zinc-500/30 text-zinc-100 border-zinc-400/40",
    Icon: Crosshair,
  },
  scatta: {
    label: "Scatta!",
    accentClass: "bg-emerald-500/30 text-emerald-200 border-emerald-400/60",
    Icon: Camera,
  },
};

export function getScoreStyles(voto: number): {
  badgeClass: string;
  label: string;
} {
  if (voto >= 8) {
    return {
      badgeClass:
        "bg-emerald-500/90 text-white border-emerald-300/70 shadow-emerald-500/30",
      label: "Ottimo",
    };
  }
  if (voto >= 5) {
    return {
      badgeClass:
        "bg-amber-400/90 text-black border-amber-200/80 shadow-amber-400/25",
      label: "Quasi",
    };
  }
  return {
    badgeClass:
      "bg-red-500/90 text-white border-red-300/70 shadow-red-500/30",
    label: "Da migliorare",
  };
}

export function DirectionBadge({ direction }: { direction: CoachDirection }) {
  const { Icon, label, accentClass } = DIRECTION_MAP[direction];

  return (
    <div
      className={`flex flex-col items-center justify-center rounded-2xl border px-3 py-2 backdrop-blur-md shrink-0 min-w-[68px] ${accentClass}`}
      aria-label={`Direzione consigliata: ${label}`}
    >
      <Icon className="h-6 w-6 stroke-[2.4]" />
      <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide">
        {label}
      </span>
    </div>
  );
}
