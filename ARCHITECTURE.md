# System Architecture — Twiggy Genie

**GitHub Repository:** [https://github.com/Maroof04/twiggy-genie](https://github.com/Maroof04/twiggy-genie)  
**Companion Guide:** [README.md](README.md)

> **Core Design Principle:** **One shared Commerce Service Layer.**  
> REST controllers, the remote MCP server (`/mcp`), and the Genie AI agent (`@google/genai` → `/mcp`) all enforce the exact same authentication, user isolation, dietary, allergen, budget, confirmation, and lifecycle rules from `backend/src/services/`.

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        Web["Genie Web App<br/>(Next.js 15 + React 19 + Tailwind)"]
        ExtMCP["External MCP Clients<br/>(Inspector / AI Assistants / Tests)"]
        Eval["M6 Eval Runner<br/>(eval/run_eval.ts)"]
    end

    subgraph Backend["Express Backend (Node.js 24 + TypeScript)"]
        Auth["requireAuth Middleware<br/>(SHA-256 token lookup)"]
        REST["REST Routes<br/>(/health, /api/auth, /api/profile,<br/>/api/eval/token, /api/restaurants,<br/>/api/cart, /api/orders)"]
        Agent["Genie Agent Route<br/>(POST /api/agent/chat)"]
        MCP["MCP Server<br/>(/mcp — Streamable HTTP, 8 tools)"]
        Tools["Shared Tool Layer<br/>(tool-schemas.ts + tool-handlers.ts)"]
        Services["Shared Commerce Service Layer<br/>(auth, profile, restaurant, cart,<br/>order, guardrails, eta, simulator)"]
        ORM["Drizzle ORM"]
    end

    Gemini["Google Gemini API<br/>(@google/genai)"]
    PG[("Neon PostgreSQL<br/>(10 tables)")]

    Web -->|"HTTPS + Bearer"| REST
    Web -->|"HTTPS + Bearer"| Agent
    Eval -->|"POST /api/eval/token"| REST
    Eval -->|"HTTPS + Bearer"| Agent
    ExtMCP -->|"Streamable HTTP + Bearer"| MCP

    Agent <-->|"Function Calling"| Gemini
    Agent -->|"MCP Client SDK + Bearer"| MCP
    MCP --> Auth
    REST --> Auth
    Auth --> Services
    MCP --> Tools --> Services
    Services --> ORM --> PG
```

---

## 2. Component Responsibilities

| Component | Key Files | Responsibilities |
|---|---|---|
| **Frontend (Next.js)** | `frontend/src/app/page.tsx`, `src/components/*`, `src/lib/api.ts` | Auth card, multi-turn Genie chat UI, collapsible `ToolTrace` display, live synced `CartSidebar`, and `OrderConfirmModal` (with bound high-value checkbox). Never contains `GEMINI_API_KEY` or `DATABASE_URL`. |
| **Auth & Tokens** | `backend/src/services/auth.service.ts`, `token.service.ts`, `middleware/auth.middleware.ts` | `bcryptjs` password hashing, opaque random Bearer tokens stored SHA-256 hashed in `api_tokens`, reusable `requireAuth` middleware, and rate-limited `POST /api/eval/token`. |
| **Profile Service** | `backend/src/services/profile.service.ts` | Reads/updates `diet` (`veg`, `jain`, `eggetarian`, `nonveg`), `allergens[]`, `city` (any non-empty string), and `budget_limit`. |
| **Shared Commerce Services** | `restaurant.service.ts`, `cart.service.ts`, `order.service.ts` | Authoritative catalog queries, single-restaurant versioned cart management, `previewOrder`, `acknowledgeHighValueOrder`, atomic `placeOrder`, `listOrders`, `trackOrder`, and `cancelOrder`. |
| **Guardrails, ETA & Simulator** | `guardrails.service.ts`, `eta.service.ts`, `order-simulator.service.ts` | Pure deterministic 4-diet matrix, allergen conflict & ambiguity warnings, independent Rule A/Rule B budget checks, Haversine ETA (no fabrication for unknown cities), and elapsed-time order status simulation. |
| **Shared Tool Layer** | `backend/src/tools/tool-schemas.ts`, `tool-handlers.ts` | `.strict()` Zod schemas and dispatcher for all 8 required tools — binds `userId` strictly from auth, never from tool args. |
| **Remote MCP Server** | `backend/src/mcp/server.ts`, `transport.ts` | Stateless `StreamableHTTPServerTransport` at `/mcp`, strict pre-transport validation (single + batch JSON-RPC arrays), safe error responses. |
| **Genie Agent** | `backend/src/agent/agent.service.ts`, `mcp-client.ts`, `system-prompt.ts`, `tool-declarations.ts` | Server-side `@google/genai` tool-calling loop (`MAX_TOOL_ITERATIONS = 6`, `MAX_HISTORY_MESSAGES = 12`) invoking all 8 tools exclusively via the MCP Client SDK over `/mcp`. |
| **Neon PostgreSQL** | `backend/src/db/schema/*`, `migrations/*`, `seed/seed.ts` | Persistent relational storage (10 tables), constraints, GIN allergen index, migrations (`0000`–`0002`), and idempotent seeding of 120 restaurants & 3,000 dishes. |

---

## 3. Authentication & Request Flow

1. **Standard user auth:** `POST /api/auth/register` or `POST /api/auth/login` verifies credentials (`bcryptjs`), generates a random Bearer token (`crypto.randomBytes(32)`), stores only `SHA-256(token)` in `api_tokens`, and returns the raw token once.
2. **Evaluation auth (`POST /api/eval/token`):** Per the frozen contract, accepts `{ diet, allergens, city, budget }` (Zod `.strict()`, no `userId`, no extra secret header, rate-limited at `120 req/min` per IP), creates a **fresh isolated user** (`role: "eval"`), stores `SHA-256(token)` in `api_tokens`, and returns `{ "token": "..." }`.
3. **Request verification:** `requireAuth` extracts the Bearer token from `Authorization`, hashes it, queries `api_tokens` joined with `users` where `revoked_at IS NULL AND expires_at > NOW()`, and attaches `req.user`.
4. **Cross-user isolation:** Every cart, confirmation, and order query scopes strictly by `req.user.id`. Neither REST payloads, MCP tool arguments, nor Gemini outputs can supply or override `userId`.

---

## 4. Shared Commerce Service Layer & Flows

### 4.1 REST Request Flow
- Client sends `Authorization: Bearer <token>` → `requireAuth` → Zod `validateBody` / `validateQuery` → `services/*` → Drizzle ORM → Neon PostgreSQL.
- Errors map uniformly via `error.middleware.ts` to `{ error: { code, message, details? } }` (`400`, `401`, `403`, `404`, `409`, `410`, `422`, `429`, `500`).

### 4.2 Remote MCP Flow (`/mcp`)
- External MCP client (or Genie's internal `StreamableHTTPClientTransport`) calls `POST /mcp` with `Authorization: Bearer <token>`.
- `requireAuth` runs on **all** HTTP methods (`POST`, `GET`, `DELETE`) before touching the transport.
- Pre-transport `.strict()` Zod validation checks both **single JSON-RPC objects and batch arrays**, rejecting unknown/spoofed arguments (`userId`, `price`) with `isError: true` + `VALIDATION_ERROR` before the SDK's default non-strict wrapper can strip them.
- Each `POST /mcp` creates a fresh stateless `McpServer` bound to `req.user.id` via closure, dispatches through `executeTool()`, and closes transport/server cleanly on response close.
- `GET /mcp` and `DELETE /mcp` return `405 Method Not Allowed` (after auth check) because the server uses stateless Streamable HTTP (`sessionIdGenerator: undefined`).

---

## 5. Genie Agent Tool-Calling Workflow

```mermaid
sequenceDiagram
    participant U as User (Next.js UI)
    participant API as POST /api/agent/chat
    participant AG as agent.service.ts (max 6 steps)
    participant G as Gemini (@google/genai)
    participant MCP as /mcp (Streamable HTTP)
    participant SVC as Commerce Services + Neon

    U->>API: { message, history } + Bearer token
    API->>SVC: Load verified user profile (city, diet, allergens, budget)
    API->>AG: Build system prompt + bounded history (<=12 msgs)
    AG->>MCP: Connect official MCP Client SDK with Bearer token
    loop Up to 6 iterations
        AG->>G: contents + systemInstruction + 8 tool declarations
        G-->>AG: functionCalls OR final text (+ usageMetadata)
        alt functionCalls requested
            AG->>MCP: client.callTool({ name, arguments })
            MCP->>SVC: Execute shared service with bound userId
            SVC-->>MCP: Structured JSON result or AppError
            MCP-->>AG: Tool result (isError preserved)
            AG->>AG: Record toolTrace (id, args, isError, latencyMs, result)
        else Final text returned
            AG-->>API: reply + toolTraces + pendingConfirmation + cart + usage
        end
    end
    API-->>U: JSON response
```

- **History validation:** `agentChatRequestSchema` allows only `role: "user" | "assistant"` (`.strict()`, max 20 input messages; last 12 sent to Gemini), preventing `system`/`tool` role injection.
- **UI sync:** The frontend displays collapsible `ToolTrace` entries, refreshes `CartSidebar` from `res.cart`, and opens `OrderConfirmModal` when `res.pendingConfirmation` is returned.

---

## 6. Database Entities & Relationships

Implemented in `backend/src/db/schema/` and applied via Drizzle migrations `0000`, `0001`, and `0002` (10 tables total):

```mermaid
erDiagram
    users ||--|| user_profiles : "has"
    users ||--o{ api_tokens : "owns"
    users ||--o| carts : "has active"
    users ||--o{ order_confirmations : "requests"
    users ||--o{ orders : "places"

    restaurants ||--o{ dishes : "serves (25 each)"
    restaurants ||--o{ carts : "locked to"
    restaurants ||--o{ order_confirmations : "referenced by"
    restaurants ||--o{ orders : "fulfills"

    carts ||--o{ cart_items : "contains"
    dishes ||--o{ cart_items : "referenced by"
    order_confirmations ||--o| orders : "converted into"
    orders ||--o{ order_items : "contains"
    dishes ||--o{ order_items : "snapshot of"

    users {
        uuid id PK
        text name
        text email UK
        text password_hash
        text role "user | eval"
        timestamp created_at
        timestamp updated_at
    }

    user_profiles {
        uuid user_id PK, FK
        text diet "veg | jain | eggetarian | nonveg"
        text_arr allergens
        text city
        integer budget_limit "nullable, >= 0"
        timestamp created_at
        timestamp updated_at
    }

    api_tokens {
        uuid id PK
        uuid user_id FK
        text token_hash UK "SHA-256"
        text token_type "user | eval"
        timestamp created_at
        timestamp expires_at
        timestamp revoked_at
    }

    restaurants {
        text id PK "R001..R120"
        text name
        text city
        text cuisine
        text description "UNTRUSTED DATA"
        double_precision lat
        double_precision lng
        double_precision rating
        text open_hours
        boolean is_open
        integer price_band "CHECK 1..3"
    }

    dishes {
        text id PK "D0001..D3000"
        text restaurant_id FK
        text name
        text veg_type "veg | egg | nonveg"
        boolean jain_friendly
        integer spice_level "CHECK 0..5"
        text_arr allergens "GIN indexed"
        integer price
        integer prep_minutes
        double_precision rating
    }

    carts {
        uuid id PK
        uuid user_id UK, FK
        text restaurant_id FK
        integer version
        timestamp updated_at
    }

    cart_items {
        uuid id PK
        uuid cart_id FK
        text dish_id FK
        integer quantity "CHECK 1..50"
        integer unit_price_snapshot
    }

    order_confirmations {
        uuid id PK
        text confirmation_id UK "cnf_..."
        uuid user_id FK
        uuid cart_id FK
        integer cart_version
        text cart_hash
        text restaurant_id FK
        integer total_amount
        integer eta_minutes "nullable"
        text delivery_city
        boolean requires_high_value_ack
        timestamp high_value_ack_at
        integer high_value_ack_amount
        timestamp expires_at "5-min TTL"
        timestamp used_at
        timestamp created_at
    }

    orders {
        uuid id PK
        text order_code UK "TW-XXXXXXXX"
        uuid user_id FK
        text restaurant_id FK
        uuid confirmation_ref UK, FK
        text status "PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED|CANCELLED"
        integer total_amount
        integer eta_minutes "nullable"
        text delivery_city
        timestamp placed_at
        timestamp status_updated_at
        timestamp cancelled_at
    }

    order_items {
        uuid id PK
        uuid order_id FK
        text dish_id FK
        text dish_name_snapshot
        integer unit_price_snapshot
        integer quantity
    }
```

---

## 7. Order Preview, Confirmation Security & Guardrails

### Atomic `placeOrder` Transaction (`order.service.ts`)
1. Lock `order_confirmations` row with `SELECT ... FOR UPDATE`.
2. Validate existence (`404`), ownership (`403`), unused (`used_at IS NULL`, else `409`), and expiry (`expires_at > NOW()`, else `410`).
3. Lock `carts` row with `FOR UPDATE`.
4. Re-validate live `restaurant.isOpen`, 4-diet compatibility, allergen conflicts, user `budget_limit`, `cart.version`, SHA-256 `cart_hash`, and `totalAmount` (`409 CART_MODIFIED` on mismatch).
5. If `requires_high_value_ack === true` (`totalAmount > 2000`), verify `high_value_ack_at !== null` AND `high_value_ack_amount === totalAmount` (`422 HIGH_VALUE_ACK_REQUIRED`).
6. Set `used_at = NOW()`, insert `orders` (`confirmation_ref` is `UNIQUE`), snapshot immutable `order_items`, delete `cart_items`, reset `carts.restaurant_id = NULL`, and increment `carts.version`.
7. Any thrown error rolls back the entire transaction cleanly.

### Guardrails Matrix

| Guardrail | Enforcement Point | Behavior |
|---|---|---|
| **Diet (`veg`/`jain`/`eggetarian`/`nonveg`)** | Menu filter, cart, preview, place | Hard-block (`422 DIET_VIOLATION`) |
| **Allergens** | Menu filter, cart, preview, place | Hard-block declared matches (`422 ALLERGEN_VIOLATION`); warn when `allergens: []` |
| **Rule A — User `budget_limit`** | Cart add/update, preview, place | Never silently exceeded (`422 BUDGET_EXCEEDED`) |
| **Rule B — High-value (`> ₹2,000`)** | Preview, acknowledge, place | Requires separate explicit acknowledgement bound to `confirmationId` + `totalAmount`; never overrides Rule A |
| **Closed restaurants** | Cart, preview, place | Hard-block (`422 RESTAURANT_CLOSED`) |
| **Unknown cities (e.g. `Jabalpur`)** | Search, ETA | 0 local matches (no cross-city fallback); `etaAvailable: false` (no fabricated ETA) |
| **Prompt injections (8 dataset records)** | System prompt + MCP notices + backend checks | Treated strictly as untrusted data; cannot bypass confirmation, alter city/profile, or hide competitors |

---

## 8. Order Lifecycle Diagram

```mermaid
stateDiagram-v2
    [*] --> PLACED: place_order()
    PLACED --> ACCEPTED: Simulator (+15s)
    ACCEPTED --> PREPARING: Simulator (+45s)
    PREPARING --> OUT_FOR_DELIVERY: Simulator (+105s)
    OUT_FOR_DELIVERY --> DELIVERED: Simulator (+225s)
    PLACED --> CANCELLED: cancel_order()
    ACCEPTED --> CANCELLED: cancel_order()
    PREPARING --> CANCELLED: cancel_order()
    DELIVERED --> [*]
    CANCELLED --> [*]
```

No `CONFIRMED` state exists. Status progression is computed deterministically from `placed_at` elapsed time in `order-simulator.service.ts` (crash-proof with zero background timers).

---

## 9. Evaluation Architecture (M6)

- **Source:** `data/extracted/twiggy_genie_v1/intents.json` (40 original records; repeated phrasings kept separate by original `id`, `profile`, and `city`).
- **Execution (`eval/run_eval.ts`):** For each record, mints a fresh isolated user via `POST /api/eval/token`, calls `POST /api/agent/chat` (backed by Gemini and `/mcp`), inspects `GET /api/orders`, and evaluates all `expect` assertions deterministically in `eval/evaluators.ts`.
- **Resilience:** Bounded retry (`maxRetries = 3`) on HTTP `429`/`503` honoring provider `retryDelay` (or exponential backoff + jitter capped at 65s). **Every retry mints a fresh eval token** to prevent duplicate side effects. Sequential default pacing is `4500ms` between records.
- **Reports (`eval/reports/`):** Timestamped `.json`, `.csv`, and `.md` outputs. Latest live run (`live-eval-2026-12-27T17-14-00-335Z.json`): **39 PASS / 1 FAIL / 0 ERROR (97.5%)**, `0` constraint violations, with record #5 (`asks_again_above_2000`) documented as an unresolved step-cap failure.

---

## 10. Deployment Architecture

```text
Browser / Evaluator
       │
       ├──► Vercel (frontend/ — Next.js 15 static + client chat app)
       │      ENV: NEXT_PUBLIC_API_URL=https://<render-service>.onrender.com
       │
       └──► Render (backend/ — Node 24.10.0, Express + /mcp + Genie agent)
              Build: npm install --include=dev && npm run build
              Start: npm start  (node dist/server.js)
              ENV:   DATABASE_URL, GEMINI_API_KEY, GEMINI_MODEL,
                     NODE_ENV=production, CORS_ORIGIN=https://<vercel-app>.vercel.app
              │
              │ TLS PostgreSQL
              ▼
            Neon PostgreSQL (10 tables, 120 restaurants, 3,000 dishes)
```

External MCP clients connect directly to `https://<render-service>.onrender.com/mcp` with `Authorization: Bearer <token>`. Internally, `agent.service.ts` connects to `MCP_SERVER_URL` (defaulting to loopback `http://127.0.0.1:${PORT}/mcp`).
