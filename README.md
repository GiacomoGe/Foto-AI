# AI Photo Coach (PWA)

Web App PWA in **Next.js (App Router)**, **TypeScript** e **Tailwind CSS** progettata come assistente fotografico AI in tempo reale, ottimizzata per **iPhone (Safari iOS)**.

## Funzionalità principali
- **Fotocamera posteriore fullscreen (`h-[100dvh]`)** con griglia regola dei terzi opzionale e `<video playsInline muted autoPlay>`.
- **Sblocco iOS nativo** tramite overlay iniziale **"Avvia Coach"** (permessi fotocamera + unlock `window.speechSynthesis` in `it-IT`).
- **Modalità Auto (Smart)**: canvas nascosto `64x64` in scala di grigi con calcolo **MAD**:
  - Stabilità fotocamera `>= 700ms` (`MAD < 8` tra frame consecutivi)
  - Cambio scena `MAD > 14` rispetto all'ultimo frame analizzato
  - Cooldown minimo `3.5s` (esteso automaticamente a `8s` in caso di rate limit HTTP 429)
- **Modalità Manuale**: invio su richiesta tramite pulsante **"Analizza"**.
- **Compressione ottimizzata**: ridimensionamento lato lungo `512px`, JPEG quality `0.65`.
- **HUD minimale**: voto `1-10` con colori semantici (rosso/giallo/verde + bordo verde sul mirino per voto `>= 8`), icona direzione, `idea`, `azione`, guida vocale ON/OFF senza accodamento (`speechSynthesis.cancel()`).
- **Scatto a piena risoluzione** con salvataggio sul dispositivo e anteprima rapida con condivisione/salvataggio nel Rullino Foto iOS.

## Variabili d'ambiente
Copia `.env.example` in `.env.local` (o impostale nelle Environment Variables di Vercel):

```bash
GEMINI_API_KEY=la_tua_chiave_google_ai_studio
GEMINI_MODEL=gemini-3.5-flash-lite
```

## Avvio locale & Deploy su Vercel
```bash
npm install
npm run dev
```

Per il deploy su Vercel:
1. Carica il repository su GitHub / GitLab / Bitbucket (o usa `vercel`).
2. Imposta `GEMINI_API_KEY` (e opzionalmente `GEMINI_MODEL`) nelle impostazioni del progetto Vercel.
3. Apri l'URL HTTPS da Safari su iPhone → **Condividi** → **Aggiungi alla schermata Home**.
