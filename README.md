# Vouch Builder Test — Night-Shift Handover Service

Action-first, source-grounded 7am hotel night-shift handover service built with **TypeScript + Next.js App Router + Gemini 2.5 Flash Structured Outputs + Deterministic Grounding Verifier**.

## Quick Start (Local)

```bash
npm install
npm test
npm run typecheck
npm run build
GEMINI_API_KEY="your-key" npm run dev
```

Open `http://localhost:3000` to use the morning manager browser view, or call `POST /handover` directly.

## API Contract (`POST /handover`)

- **Request body:** `{ hotel: { id, name, timezone }, events: [...], proseText: "...", morningDate: "YYYY-MM-DD" }`
- **Shift cutoff:** Previous day `23:00` through `morningDate` `07:00` in `hotel.timezone`. Events and prose sections strictly after `07:00` are excluded before model synthesis.
- **Response:** `{ morningDate, hotel, shiftWindow, items, sources, warnings }`
  - `items[]`: `{ text, priority: "act" | "pending" | "fyi", state: "still_open" | "newly_resolved" | "new_tonight" | "resolved_earlier", refs: string[] }`
  - `sources`: Verbatim raw event descriptions and prose excerpts keyed by ID (populated deterministically by the server, never LLM-generated).
  - `warnings`: Explicit flags for empty feeds, ambiguous post-midnight relative dates, prompt-injection attempts, contradictions, and dropped ungrounded statements.
- **Error semantics:**
  - `400 Bad Request` on malformed JSON, invalid calendar dates/timezones/timestamps, duplicate IDs, or wrong field types.
  - `405 Method Not Allowed` on `GET /handover`.
  - `502` / `503` on upstream model failure or post-generation integrity violation (never masquerades as an empty `200 OK` handover).

## Live Deployment

- **Browser View:** https://vouch-night-handover-amber.vercel.app
- **API Endpoint:** `POST https://vouch-night-handover-amber.vercel.app/handover`

## Sample `curl` Command

```bash
curl -sS -X POST "https://vouch-night-handover-amber.vercel.app/handover" \
  -H "Content-Type: application/json" \
  -d '{
    "hotel": { "id": "lumen-sg", "name": "Lumen Boutique Hotel", "timezone": "+08:00" },
    "events": [
      {
        "id": "evt_0002",
        "timestamp": "2026-05-26T00:20:00+08:00",
        "type": "maintenance",
        "room": "112",
        "guest": "Sarah Wong",
        "description": "Aircon not cooling. Guest moved to room 115. Room 112 marked OUT OF ORDER.",
        "status": "unresolved"
      }
    ],
    "proseText": "## Night of Wed 27 May -> morning Thu 28 May\n- Room 112 aircon compressor needs ordering, stays OOO.",
    "morningDate": "2026-05-29"
  }'
```

To test the full Lumen Boutique Hotel dataset from `data/events.json` and `data/night-logs.md`:

```bash
node -e '
const fs = require("fs");
const ev = JSON.parse(fs.readFileSync("data/events.json","utf8"));
const proseText = fs.readFileSync("data/night-logs.md","utf8");
process.stdout.write(JSON.stringify({ hotel: ev.hotel, events: ev.events, proseText, morningDate: "2026-05-30" }));
' | curl -sS -X POST "https://vouch-night-handover-amber.vercel.app/handover" -H "Content-Type: application/json" --data-binary @-
```

## Key Documentation

- [AGENTS.md](./AGENTS.md) — Engineering invariants and agent rules for this codebase.
- [DECISIONS.md](./DECISIONS.md) — Architecture tradeoffs, grounding verification, and AI verification log.
