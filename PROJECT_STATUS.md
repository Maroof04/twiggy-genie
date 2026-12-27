# Project Status — Twiggy Genie

| Phase | Scope | Status | Notes |
|---|---|---|---|
| **Phase 1** | Assignment analysis, dataset inspection, planning docs | **Completed** | 6 planning docs created; dataset verified (120 restaurants, 3,000 dishes, 40 intents) |
| **Phase 1.1** | Architecture corrections & contract freeze | **Completed** | Froze `POST /api/eval/token`, `ACCEPTED` lifecycle, 4 diets, 2 budget rules, Neon + Drizzle + `@google/genai` |
| **Phase 2** | Backend foundation, DB schema, seeding, Auth & Eval token | **Completed & Approved** | Neon migrated (`0000`, `0001`), 120 restaurants & 3,000 dishes seeded, 23/23 tests passed, `price_band` `1..3` constraint verified |
| **Phase 3** | Commerce API & Guardrails (M2 + M5) | **Completed & Approved** | 5 commerce tables (`0002`), shared services, guardrails, ETA, lifecycle simulator, REST endpoints, 39/39 tests passed |
| **Phase 4** | Remote MCP Server (`/mcp`, 8 tools) (M3) | **Completed & Approved** | Official `@modelcontextprotocol/sdk` stateless Streamable HTTP at `/mcp`, all 8 tools, batch-strict validation, 43/43 tests passed |
| **Phase 5** | Genie AI Agent (`@google/genai`) + Web UI (M4) | **Completed & Approved** | Backend `POST /api/agent/chat` via `@google/genai` + real `/mcp` (**52/52 tests passed**); Next.js `frontend/` built cleanly |
| **Phase 6** | Reproducible Evaluation Script (M6) | **Completed (known unresolved failure)** | Live Gemini eval: **39 PASS / 1 FAIL out of 40 (97.5%)**, `0` infrastructure/API errors, `0` constraint violations. **Record #5 (`asks_again_above_2000`) is intentionally unresolved** and preserved untouched. |
| **Phase 7** | Deployment (Neon + Render + Vercel) | **Stage 2 ready (not deployed)** | Stage 1 deployment audit completed; Stage 2 minimal readiness changes applied (root `.gitignore`, status update). Waiting for approval to deploy. |
| **Phase 8** | Final Walkthrough / Polish | Pending | Not started |
