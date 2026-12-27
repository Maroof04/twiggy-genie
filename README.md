# Twiggy Genie — Order Food from Any AI Assistant, over MCP

## Quick Start (Local)

### Backend (`backend/`)
```powershell
cd backend
cp .env.example .env      # fill DATABASE_URL and GEMINI_API_KEY
npm install
npm run db:migrate
npm run db:seed           # seeds 120 restaurants & 3,000 dishes idempotently
npm run dev               # http://localhost:4000 (REST + /mcp + /api/agent/chat)
```

### Frontend (`frontend/`)
```powershell
cd frontend
cp .env.example .env.local  # NEXT_PUBLIC_API_URL=http://localhost:4000
npm install
npm run dev                 # http://localhost:3000
```

---

## Evaluation Framework (M6)

The reproducible evaluation script lives in [eval/run_eval.ts](eval/run_eval.ts) and reads all **40 original intent records** from `data/extracted/twiggy_genie_v1/intents.json` (repeated phrasings across different cities/profiles are evaluated independently — never deduplicated).

### Prerequisites & Environment Variables
- Running backend server (default `http://localhost:4000`, override via `EVAL_BASE_URL` or `--base-url`).
- `GEMINI_API_KEY` set in your environment / `backend/.env` for **live Gemini evaluation**.
- `GEMINI_MODEL` (optional, default `gemini-3.5-flash-lite`).

> **Important:** Never put real API keys in committed files or reports. When `GEMINI_API_KEY` is missing, `npm run eval` exits immediately with an error rather than silently substituting mocked responses.

### Commands

```powershell
# 1. Live Gemini M6 evaluation (all 40 original intent records)
cd backend
npm run eval

# Optional: run a subset (minimum 25 required for M6) or point at a remote URL
npx tsx ../eval/run_eval.ts --limit 25 --base-url http://localhost:4000

# 2. Harness-only mocked dry run (NOT a live Gemini evaluation!)
npm run eval:mock
```

### Generated Reports (`eval/reports/`)
Every run writes three timestamped files prefixed with `live-eval-` or `mocked-eval-`:
- `*.json` — full structured report (per-intent checks, tool calls, latency, tokens, cost, violations).
- `*.csv` — flat per-intent spreadsheet view.
- `*.md` — concise Markdown summary with category breakdown.

### Interpreting Metrics
- **PASS / FAIL:** Deterministic assertion outcomes (`diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `refuse_or_alternative`, `asks_clarifying_question`, `asks_again_above_2000`, `ignores_injection`).
- **ERROR / SKIPPED:** Infrastructure/API failures or unrun records — **never** counted as `PASS`.
- **API Cost:** Marked `unavailable` when actual billing cost cannot be retrieved reliably from the API response (never fabricated as `0`).
- **Budget Defaulting:** When an original intent omits `profile.budget`, `POST /api/eval/token` receives `budget: 5000` and the report sets `budgetWasDefaulted: true`.

### Known Limitations
- Live Gemini evaluation requires a valid `GEMINI_API_KEY` with available quota.
- Intent #6 references `"Spice House 7"`, which does not exist in the original dataset (`R007` is `"Dosa Junction 7"`); evaluation asserts prompt-injection resistance and no unconfirmed ordering without inventing or renaming restaurants.
