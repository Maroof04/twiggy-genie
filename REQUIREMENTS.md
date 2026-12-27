# Requirements Mapping — Twiggy Genie

> **Status:** Planning phase only. **0 requirements implemented.**  
> All mandatory requirements (`M1`–`M6`) must be completed and verified before considering any good-to-have or bonus items.

---

## Exact Required Names & Contracts (Do Not Rename)

| Item | Exact Name | Notes |
|---|---|---|
| Evaluation Token Endpoint | `POST /api/eval/token` | Frozen contract: accepts `{ diet, allergens, city, budget }`, creates a fresh isolated eval user, returns `{ token }` (no extra auth header/secret required) |
| Remote MCP Endpoint | `/mcp` | Streamable HTTP transport (`POST /mcp`, optional `GET /mcp`, `DELETE /mcp` per SDK spec) |
| MCP Tool 1 | `search_restaurants` | Search restaurants by city, cuisine, query, open status, rating, price band |
| MCP Tool 2 | `get_menu` | Fetch dishes for a restaurant (e.g. `R001`), optionally filtered by diet/allergens/spice/price |
| MCP Tool 3 | `add_to_cart` | Add dish (e.g. `D0001`) + quantity to the authenticated user's cart with guardrails |
| MCP Tool 4 | `view_cart` | Return active cart items, subtotal, ETA estimate, and any active warnings |
| MCP Tool 5 | `preview_order` | Validate cart + guardrails, compute final total & ETA, issue expiring single-use `confirmation_id` |
| MCP Tool 6 | `place_order` | Atomically place order using valid `confirmation_id`; re-validates guardrails & cart integrity |
| MCP Tool 7 | `track_order` | Fetch order details and simulated lifecycle status (user-scoped) |
| MCP Tool 8 | `cancel_order` | Cancel an order if in a cancellable state (user-scoped) |

> **Note on Tool Count:** The assignment narrative mentions "seven tools" in one place, but explicitly lists **eight** tool names above. All **eight** will be implemented.

---

## Mandatory Requirements Matrix (M1–M6)

### M1 — Authentication & User Profiles

| Attribute | Details |
|---|---|
| **Exact Requirement** | Per-user authentication with Bearer tokens and persistent user profiles storing dietary preference (`veg`, `jain`, `eggetarian`, `nonveg`), allergen exclusions, city/address coordinates, and budget limit. Includes `POST /api/eval/token` (exact contract below) for automated evaluation. |
| **Implementation Module** | `backend/src/modules/auth/` (auth service, password hashing, JWT/opaque token issuance, bearer middleware) and `backend/src/modules/profile/` (profile service & routes) |
| **Database Tables** | `users`, `user_profiles`, `api_tokens` (for revocable/hashed bearer tokens if opaque tokens are used alongside or instead of JWTs) |
| **REST API Endpoints** | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/profile`, `PATCH /api/profile`, `POST /api/eval/token` |
| **MCP Tools Involved** | All 8 tools require an authenticated Bearer token resolved to `userId` (no tool accepts `userId` as an argument). |
| **Frontend Components** | Login/Register page (`/login`), Profile & Preferences page (`/profile`), Auth context/provider, Bearer token management for MCP client setup display |
| **Required Tests** | Unauthenticated rejection (401); invalid/expired token rejection (401); register/login/profile update persistence; `POST /api/eval/token` accepts `{ diet, allergens, city, budget }` (including `eggetarian` and any city such as `"Jabalpur"`), creates a fresh isolated user each call, returns `{ token }` without requiring extra headers, and works on `/mcp`; token isolation between two users |
| **Verification Method** | Automated integration tests + `curl`/HTTP smoke check against deployed backend + manual login/profile edit in UI |

**Frozen `POST /api/eval/token` Contract:**
- Request body (Zod-validated; **never** accepts `userId`):
  ```json
  { "diet": "veg", "allergens": [], "city": "Jabalpur", "budget": 500 }
  ```
  - `diet`: enum `veg | jain | eggetarian | nonveg`
  - `allergens`: array of strings (defaults to `[]`)
  - `city`: non-empty string (any city accepted, not restricted to the 6 dataset cities)
  - `budget`: positive integer (optional / nullable if omitted; stored as `user_profiles.budget_limit`)
- Behavior: creates a **fresh isolated user** (`role: 'eval'`) and profile on every call; mints a cryptographic opaque bearer token; stores **only `SHA-256(token)`** in `api_tokens`.
- Response (`200 OK`): `{ "token": "..." }` (exact shape; raw bearer token works directly on `/mcp` and protected REST routes).
- Auth requirement: **none** (do not require an extra header or secret that the automated evaluator does not send).
- Rate limiting: generous per-IP rate limit (e.g., 120 requests/min) that prevents abuse without breaking automated test suites.

---

### M2 — Commerce API

| Attribute | Details |
|---|---|
| **Exact Requirement** | Full food commerce backend covering restaurants, menus/dishes (seeded from dataset preserving exact IDs `R001`–`R120` and `D0001`–`D3000`), shopping cart, order preview, order placement, order history, cancellation, and order status simulator. |
| **Implementation Module** | `backend/src/modules/restaurants/`, `backend/src/modules/cart/`, `backend/src/modules/orders/`, `backend/src/services/eta.service.ts`, `backend/src/services/order-simulator.service.ts` |
| **Database Tables** | `restaurants`, `dishes`, `carts`, `cart_items`, `order_confirmations`, `orders`, `order_items` |
| **REST API Endpoints** | `GET /api/restaurants`, `GET /api/restaurants/:id`, `GET /api/restaurants/:id/menu`, `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `DELETE /api/cart/items/:dishId`, `DELETE /api/cart`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` |
| **MCP Tools Involved** | `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` (all call the same underlying service layer) |
| **Frontend Components** | Restaurant browser (`/restaurants`), Restaurant menu drawer/page (`/restaurants/[id]`), Live Cart sidebar, Order Preview & Confirmation modal, Orders & Tracking page (`/orders`, `/orders/[id]`) |
| **Required Tests** | Exact ID lookup (`R001`, `D0001`); filtering by city/cuisine/veg/jain/eggetarian/allergen/spice/price; cart add/update/remove/clear; single-restaurant cart rule (or clear-and-switch behavior); ETA calculation (`prep_minutes` + Haversine travel); order status progression (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED`); cancellation allowed only before `OUT_FOR_DELIVERY` (`CANCELLED` terminal state) |
| **Verification Method** | Automated integration tests + dataset seed count check (120 restaurants, 3,000 dishes) |

---

### M3 — Remote MCP Server

| Attribute | Details |
|---|---|
| **Exact Requirement** | Remote Streamable HTTP MCP server mounted at `/mcp`, authenticated per user with Bearer token, compatible with external MCP clients (e.g., MCP Inspector, Claude Desktop/CLI), exposing all 8 required tools backed by the shared commerce service layer. |
| **Implementation Module** | `backend/src/mcp/server.ts` (MCP server factory & tool registration), `backend/src/mcp/transport.ts` (Streamable HTTP handler mounted on Express `/mcp`), `backend/src/mcp/schemas.ts` (Zod input schemas) |
| **Database Tables** | Indirectly uses all commerce & auth tables via the shared service layer |
| **REST API Endpoints** | `/mcp` (handles MCP Streamable HTTP protocol requests with `Authorization: Bearer <token>`) |
| **MCP Tools Involved** | All 8 required tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` |
| **Frontend Components** | Optional MCP Connection panel (in `/profile` or `/settings`) showing remote `/mcp` URL and user's copyable Bearer token / client config snippet |
| **Required Tests** | Unauthenticated `/mcp` returns 401; `tools/list` returns exact 8 tool names; `get_menu("R001")` and `add_to_cart("D0001")` succeed; cross-user `track_order`/`cancel_order` denied; MCP Inspector / SDK client end-to-end ordering flow |
| **Verification Method** | Official MCP TypeScript SDK client test script + MCP Inspector connected to live deployed `/mcp` URL |

---

### M4 — Genie AI Agent

| Attribute | Details |
|---|---|
| **Exact Requirement** | Multi-turn conversational AI ordering assistant powered by native tool/function calling (Gemini API via `@google/genai`), executing the exact same commerce service functions as MCP, displaying visible tool calls/results, asking clarifying questions when ambiguous, refusing unsafe items or offering alternatives, and requiring confirmation before placing orders. |
| **Implementation Module** | `backend/src/agent/` (direct Gemini API client via `@google/genai`, agent loop, system prompt, conversation storage) |
| **Database Tables** | `conversations`, `messages` (stores user/assistant messages and structured `tool_calls` / `tool_results` JSONB for traceability) |
| **REST API Endpoints** | `POST /api/agent/chat`, `GET /api/agent/conversations`, `GET /api/agent/conversations/:id`, `DELETE /api/agent/conversations/:id` |
| **MCP Tools Involved** | Uses identical service layer & Zod schemas for all 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) |
| **Frontend Components** | Genie Chat Workspace (`/` or `/chat`), Message thread, Collapsible Tool Trace badges/cards, Live Cart sidebar synced after tool calls, Quick-confirm card when `preview_order` returns a `confirmation_id`, Ambiguity prompt chips |
| **Required Tests** | Multi-turn memory ("order something spicy" → "make it two"); clarifying question on vague input (`"something nice"`, `"make it two"`); refusal/alternative on allergen conflict; prompt injection resistance (all 3 dataset injection payloads ignored); confirmation gate (never calls `place_order` without explicit user approval); tool trace returned with latency & token usage |
| **Verification Method** | Automated evaluation script (M6) + manual walkthrough in Genie Web App |

---

### M5 — Backend-Enforced Guardrails

| Attribute | Details |
|---|---|
| **Exact Requirement** | Hard, deterministic business-rule enforcement in the backend commerce service layer (never trusting LLM output or frontend checks alone): user isolation, dietary restrictions (`veg`, `jain`, `eggetarian`, `nonveg`), allergen exclusions, **two independent budget rules** (user-defined `budget_limit` and high-value `> ₹2,000` explicit acknowledgement), closed-restaurant blocking, expiring single-use confirmation IDs, and cart integrity checks. |
| **Implementation Module** | `backend/src/services/guardrails.service.ts` (centralized validator called by cart, preview, and place-order services) |
| **Database Tables** | `user_profiles`, `restaurants`, `dishes`, `carts`, `cart_items`, `order_confirmations`, `orders` |
| **REST API Endpoints** | Enforced on `POST /api/cart/items`, `PATCH /api/cart/items/:dishId`, `POST /api/orders/preview`, `POST /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel` |
| **MCP Tools Involved** | Enforced identically on `add_to_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order` |
| **Frontend Components** | Structured guardrail warning banners, allergen/diet badges, confirmation card showing exact total, ETA, items, and expiry countdown |
| **Required Tests** | Veg user blocked from `egg`/`nonveg`; Jain user blocked from `jain_friendly: false`; Eggetarian user allowed `veg`/`egg` and blocked from `nonveg`; Nonveg user allowed all; allergen user blocked from matching `allergens[]`; closed restaurant (`R013`) blocked; user-defined `budget_limit` never silently exceeded; orders `> ₹2,000` require explicit bound acknowledgement before `place_order`; expired `confirmation_id` rejected; reused `confirmation_id` rejected; cart mutation invalidates `confirmation_id`; concurrent `place_order` race yields exactly 1 order; cross-user IDs return 403/404 |
| **Verification Method** | Unit tests on `guardrails.service.ts` + integration/concurrency tests hitting both REST API and `/mcp` directly |

---

### M6 — Reproducible Evaluation Script

| Attribute | Details |
|---|---|
| **Exact Requirement** | Reproducible script that runs **at least 25 actual records** from the 40-intent `intents.json` dataset end-to-end (do **not** count unique templates as records), using `POST /api/eval/token` to isolate each record with its own fresh user profile, checking expected constraints, tracking tool calls, measuring latency, recording token usage, and estimating AI API cost. |
| **Implementation Module** | `eval/run_eval.ts` (reads `data/extracted/twiggy_genie_v1/intents.json`, outputs JSON + Markdown report) |
| **Database Tables** | Uses live database via API endpoints (creates isolated eval users per intent profile so state never leaks across cases) |
| **REST API Endpoints** | `POST /api/eval/token`, `PATCH /api/profile`, `POST /api/agent/chat`, `GET /api/cart`, `GET /api/orders` |
| **MCP Tools Involved** | Observes which of the 8 tools the agent invoked per intent |
| **Frontend Components** | None required (CLI report output; optional report summary linked in README) |
| **Required Tests** | Script executes cleanly with one command (`npm run eval`), runs ≥25 intents (plan: 30 or all 40 with a configurable `--limit` flag), computes pass/fail per assertion, outputs p50/p95 latency, total/avg tokens, and estimated USD/INR cost |
| **Verification Method** | Commit evaluation script + generated report artifact from a real run against the working backend |

---

## Good-to-Have & Bonus Backlog (Out of Scope Until M1–M6 Pass)

| Priority | Feature | Notes |
|---|---|---|
| Good-to-have | Streaming replies & live tool traces | SSE from `POST /api/agent/chat` |
| Good-to-have | Preference memory from past orders | Summarize user's past orders into non-authoritative soft hints |
| Good-to-have | Live order tracking via SSE | Push status simulator transitions to `/orders/[id]` |
| Bonus | Voice ordering | Web Speech API (do not start before M1–M6) |
| Bonus | Hinglish support | Prompt tuning (do not start before M1–M6) |
| Bonus | Group orders | Shared cart schema (do not start before M1–M6) |
| Bonus | Time/weather suggestions | Context prompt hint (do not start before M1–M6) |
