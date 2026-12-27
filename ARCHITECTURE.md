# System Architecture — Twiggy Genie

> **Core Principle:** **One shared Commerce Service Layer.**  
> REST API controllers, the remote MCP server (`/mcp`), and the Genie AI agent all invoke the **exact same service functions** with the same authenticated `userId` and deterministic guardrails. No duplicated business logic.

---

## 1. High-Level Architecture

```mermaid
flowchart LR
    subgraph Clients["Clients"]
        Web["Genie Web App<br/>(Next.js + React + Tailwind)"]
        ExtMCP["External MCP Clients<br/>(Inspector / Claude / Automated Tests)"]
        Eval["Evaluation Script<br/>(eval/run_eval.ts)"]
    end

    subgraph Backend["Twiggy Backend (Node.js + Express + TypeScript)"]
        AuthMW["Bearer Auth Middleware<br/>(resolves userId)"]
        REST["REST Routes<br/>(/api/auth, /api/profile, /api/restaurants,<br/>/api/cart, /api/orders, /api/eval/token)"]
        MCP["MCP Streamable HTTP Server<br/>(/mcp — 8 tools)"]
        Agent["Genie AI Agent<br/>(/api/agent/chat — native tool calling)"]
        Services["Shared Commerce Service Layer<br/>(Restaurants, Cart, Orders, Guardrails, ETA, Simulator)"]
        DBLayer["Drizzle ORM"]
    end

    LLM["Gemini API<br/>(@google/genai)"]
    PG[("Neon PostgreSQL")]

    Web -->|HTTPS + Bearer| REST
    Web -->|HTTPS + Bearer| Agent
    Eval -->|HTTPS + POST /api/eval/token| REST
    Eval -->|HTTPS + Bearer| Agent
    ExtMCP -->|Streamable HTTP + Bearer| MCP

    REST --> AuthMW --> Services
    MCP --> AuthMW --> Services
    Agent --> AuthMW
    Agent <-->|Tool Calling| LLM
    Agent --> Services

    Services --> DBLayer --> PG
```

---

## 2. Frozen Technology Stack

| Layer | Frozen Choice | Why It Fits |
|---|---|---|
| **Frontend** | Next.js (App Router) + TypeScript + Tailwind CSS | Clean routing, fast Vercel deployment, straightforward to explain |
| **Backend** | Express + TypeScript | Predictable HTTP middleware for REST + `/mcp` Streamable HTTP transport; easy Render deployment |
| **Database** | **Neon PostgreSQL** | Pure managed Postgres with strong ACID transactions, native `text[]` + GIN index for `allergens`, zero extra SDK overhead |
| **ORM** | **Drizzle ORM** | Type-safe, SQL-like queries that are easy to read and explain in a walkthrough |
| **MCP Server** | **Official `@modelcontextprotocol/sdk`** (`StreamableHTTPServerTransport`) | Guaranteed spec compliance for automated hidden tests & external MCP clients |
| **AI Provider** | **Gemini API using `@google/genai`** | Native function/tool calling, built-in token usage metadata (`usageMetadata`), generous free tier, single simple implementation |
| **Validation** | **Zod** | Single source of truth for REST payloads, MCP tool input schemas, and LLM tool argument validation |
| **Auth** | Cryptographic opaque tokens (`crypto.randomBytes(32)`) stored SHA-256 hashed in `api_tokens` | Immediately revocable, dead simple to reason about; `crypto.scrypt` for password hashing (no native build issues) |
| **Frontend Hosting** | **Vercel** | Zero-config Next.js deployment |
| **Backend Hosting** | **Render** | Reliable Express + `/mcp` hosting (document cold-start warmup ping before walkthrough/tests) |

*Scope discipline:* Keep the Gemini integration direct and readable — do **not** add an unnecessary multi-provider abstraction layer.

---

## 3. Component Responsibilities

| Component | Owns | Does NOT Own |
|---|---|---|
| **Auth & Profile Module** | Register/login, password hashing, bearer token issuance & verification, `POST /api/eval/token`, user dietary/allergen/city/budget preferences | Cart or order logic |
| **Restaurants Module** | Listing, filtering, searching restaurants and menus; preserving exact IDs `R001`–`R120` and `D0001`–`D3000`; wrapping descriptions as untrusted data | Direct cart mutations |
| **Cart Module** | Getting active user cart, adding/updating/removing dishes, enforcing single-restaurant cart consistency, computing subtotal & ETA | Bypassing guardrails |
| **Guardrails Service** | Deterministic checks for `is_open`, diet (`veg`, `jain`, `eggetarian`, `nonveg`), `allergens[]`, user-defined `budget_limit`, high-value threshold (`> ₹2,000`), and confirmation integrity | LLM prompting |
| **Orders Module** | `preview_order` (creates expiring single-use confirmation record + cart hash), `place_order` (atomic DB transaction), `track_order`, `cancel_order`, status simulator | Calling the LLM |
| **ETA Service** | Haversine distance between restaurant `(lat, lng)` and user `(lat, lng)` (with city-center fallback) + `prep_minutes` | Hardcoded ETAs |
| **MCP Server (`/mcp`)** | Translating MCP tool calls into shared service calls, enforcing Bearer auth before dispatching any tool | Separate business rules |
| **Genie Agent Module** | Multi-turn message history, system prompt, tool declarations, bounded tool-calling loop, capturing tool trace + latency + tokens | Direct SQL queries |
| **Genie Web App** | Rendering chat, visible tool traces, live cart, order preview/confirm modal, restaurants, orders, profile | Enforcing security rules (UI mirrors backend errors only) |

---

## 4. Database ER Diagram

```mermaid
erDiagram
    users ||--|| user_profiles : "has"
    users ||--o{ api_tokens : "owns"
    users ||--o| carts : "has active"
    users ||--o{ orders : "places"
    users ||--o{ order_confirmations : "requests"
    users ||--o{ conversations : "starts"

    restaurants ||--o{ dishes : "serves (25 each)"
    restaurants ||--o{ carts : "locked to"
    restaurants ||--o{ orders : "fulfills"

    carts ||--o{ cart_items : "contains"
    dishes ||--o{ cart_items : "referenced by"

    orders ||--o{ order_items : "contains"
    dishes ||--o{ order_items : "snapshot of"

    order_confirmations ||--o| orders : "converted into"
    conversations ||--o{ messages : "contains"

    users {
        uuid id PK
        text email UK
        text password_hash
        text name
        text role "user | eval"
        timestamp created_at
    }

    user_profiles {
        uuid user_id PK, FK
        text diet "veg | jain | eggetarian | nonveg"
        text_arr allergens "peanut, dairy, gluten, soy, tree_nut, egg, shellfish"
        text city "any non-empty string"
        text address_text
        double_precision lat
        double_precision lng
        integer budget_limit "nullable, INR"
        timestamp updated_at
    }

    api_tokens {
        uuid id PK
        uuid user_id FK
        text token_hash UK "SHA-256 of bearer token"
        text label "web | mcp | eval"
        timestamp expires_at
        timestamp revoked_at
        timestamp created_at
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
        integer price_band
    }

    dishes {
        text id PK "D0001..D3000"
        text restaurant_id FK
        text name
        text veg_type "veg | egg | nonveg"
        boolean jain_friendly
        integer spice_level "0..5"
        text_arr allergens
        integer price "INR"
        integer prep_minutes
        double_precision rating
    }

    carts {
        uuid id PK
        uuid user_id UK, FK
        text restaurant_id FK "nullable when empty"
        integer version "increments on every mutation"
        timestamp updated_at
    }

    cart_items {
        uuid id PK
        uuid cart_id FK
        text dish_id FK
        integer quantity
        integer unit_price_snapshot
    }

    order_confirmations {
        uuid id PK
        text confirmation_id UK "crypto random opaque ID"
        uuid user_id FK
        uuid cart_id FK
        integer cart_version "must match cart.version"
        text cart_hash "SHA-256 of sorted items+qty+price+restaurant"
        integer total_amount
        integer eta_minutes
        text delivery_address
        boolean requires_high_value_ack "true if total > 2000"
        timestamp high_value_ack_at "nullable; bound to confirmation + total"
        integer high_value_ack_amount "nullable; must match total_amount"
        timestamp expires_at "e.g. now + 5 min"
        timestamp used_at "NULL until consumed"
        timestamp created_at
    }

    orders {
        uuid id PK
        text order_code UK "e.g. TW-XXXXXX"
        uuid user_id FK
        text restaurant_id FK
        uuid confirmation_ref UK, FK "unique prevents duplicates"
        text status "PLACED|ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED|CANCELLED"
        integer total_amount
        integer eta_minutes
        text delivery_address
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

    conversations {
        uuid id PK
        uuid user_id FK
        text title
        timestamp created_at
        timestamp updated_at
    }

    messages {
        uuid id PK
        uuid conversation_id FK
        text role "user | assistant | tool"
        text content
        jsonb tool_calls
        integer latency_ms
        integer input_tokens
        integer output_tokens
        timestamp created_at
    }
```

**Recommended Indexes:**
- `restaurants(city, is_open)`, `restaurants(cuisine)`
- `dishes(restaurant_id)`, `dishes(veg_type, jain_friendly)`, `dishes(price)`, `GIN(dishes.allergens)`
- `orders(user_id, placed_at DESC)`
- `api_tokens(token_hash)` (unique)
- `order_confirmations(confirmation_id)` (unique)

---

## 5. Communication Flows

### 5.1 REST API Flow
1. Client sends `Authorization: Bearer <token>` on protected routes.
2. Express `requireAuth` middleware hashes the token, looks up `api_tokens` (checking `revoked_at IS NULL` and `expires_at > NOW()`), and attaches `req.user = { id, role }`.
3. Route handler validates body/query/params using **Zod**.
4. Handler calls the corresponding service in `services/` passing `req.user.id`.
5. Errors map consistently to JSON `{ error: { code, message, details? } }` with proper HTTP status codes (`400`, `401`, `403`, `404`, `409`, `422`).

### 5.2 Remote MCP Flow (`/mcp`)
1. External MCP client connects to `POST /mcp` with `Authorization: Bearer <token>`.
2. Express `requireAuth` middleware runs **before** the MCP transport handles any request. Unauthenticated or invalid requests immediately return `401`.
3. A fresh MCP `Server` instance (or stateless `StreamableHTTPServerTransport` per request) binds the authenticated `userId` via closure so **no tool accepts `userId` as an argument**.
4. Each of the 8 registered tools validates input with the exact same **Zod schemas** and calls the **same commerce service functions** as REST.
5. Tool results return structured JSON (plus human-readable text summary) and flag errors cleanly using MCP `isError: true`.
6. **Stateless Streamable HTTP recommendation:** For Render hosting and automated hidden tests, stateless per-request `StreamableHTTPServerTransport` (`sessionIdGenerator: undefined`) avoids stale in-memory sessions across restarts or horizontal scaling while staying 100% compliant with the MCP Streamable HTTP specification.

### 5.3 Bearer-Token Authentication Flow
- **Standard users:** `POST /api/auth/register` or `POST /api/auth/login` → generates 32 random bytes (`base64url`), stores `SHA-256(token)` in `api_tokens` with expiry (e.g., 7 days), returns raw token once.
- **Automated evaluation (`POST /api/eval/token` — frozen contract):**
  - Accepts Zod-validated JSON: `{ "diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": string[], "city": string, "budget"?: number }`.
  - **No extra auth header or secret required.** Never accepts `userId` from the request.
  - Creates a **fresh isolated user** (`role: "eval"`) and `user_profiles` row on every request (accepts any non-empty `city`, including cities outside the 6 dataset cities such as `"Jabalpur"`).
  - Mints a cryptographic opaque bearer token, stores **only `SHA-256(token)`** in `api_tokens` (`label: "eval"`), and returns exact shape: `{ "token": "..." }`.
  - Token works identically against `/mcp` and protected REST routes.
  - Protected by a generous per-IP rate limit (e.g., 120 req/min) so automated suites never hit spurious 429s.

### 5.4 Genie Agent Tool-Calling Flow
```mermaid
sequenceDiagram
    participant U as User (Web App)
    participant API as POST /api/agent/chat
    participant AG as Agent Loop (max 6 turns)
    participant LLM as Gemini API (@google/genai)
    participant SVC as Shared Commerce Services
    participant DB as PostgreSQL

    U->>API: message + conversationId
    API->>DB: Load recent messages + user profile
    API->>AG: Build system prompt (safety + profile + untrusted data rule)
    loop Up to max steps (6)
        AG->>LLM: messages + 8 tool schemas
        LLM-->>AG: tool_calls OR final text (+ usage tokens)
        alt LLM requested tool calls
            AG->>SVC: Execute tool(s) with bound userId
            SVC->>DB: Validate guardrails + query/mutate
            SVC-->>AG: Tool result (restaurant text wrapped as untrusted data)
            AG->>AG: Append tool result & trace entry (latency, status)
        else LLM returned final answer
            AG-->>API: Final reply + toolTraces + latency + tokenUsage
        end
    end
    API->>DB: Persist messages & tool traces
    API-->>U: JSON response (reply, toolTraces, cart, pendingConfirmation)
```

---

## 6. Cart Management

- Each user has at most **one active cart** (`carts.user_id` unique).
- **Single-restaurant rule:** A cart is locked to one `restaurant_id`. If the user adds a dish from a *different* restaurant, return a clear conflict error (`CART_RESTAURANT_MISMATCH`) explaining how to clear/switch, rather than silently mixing kitchens or deleting items without asking.
- **Cart versioning:** Every add, update, remove, or clear increments `carts.version` and updates `updated_at`.
- **Server-computed pricing:** `unit_price_snapshot` is always read from `dishes.price` in PostgreSQL, never accepted from the client or LLM.
- **Empty cart cleanup:** When the last item is removed, set `carts.restaurant_id = NULL` and increment `version`.

---

## 7. Order Confirmation Lifecycle

```mermaid
stateDiagram-v2
    [*] --> CartReady: Items added (guardrails pass)
    CartReady --> Previewed: preview_order()<br/>(validates guardrails, computes hash,<br/>creates confirmation_id, TTL = 5 min)
    Previewed --> CartReady: Cart modified<br/>(version/hash changes -> old ID invalid)
    Previewed --> Expired: TTL elapsed (> 5 min)
    Previewed --> Placed: place_order(confirmation_id)<br/>(atomic DB transaction)
    Placed --> Accepted: Simulator (+15s)
    Accepted --> Preparing: Simulator (+30s)
    Preparing --> OutForDelivery: Simulator (+60s)
    OutForDelivery --> Delivered: Simulator (+120s)
    Placed --> Cancelled: cancel_order()
    Accepted --> Cancelled: cancel_order()
    Preparing --> Cancelled: cancel_order()
```

**Order Status Simulator (Simple & Reliable):**
Instead of fragile in-memory `setTimeout` timers that die when Render restarts, compute simulated status deterministically from **`placed_at` elapsed time** inside `order-simulator.service.ts` (unless `status === 'CANCELLED'`):
- `0–15s`: `PLACED`
- `15–45s`: `ACCEPTED`
- `45–105s`: `PREPARING`
- `105–225s`: `OUT_FOR_DELIVERY`
- `> 225s`: `DELIVERED`

**High-Value Order Confirmation (`> ₹2,000`):**
1. `preview_order` generates an expiring single-use `confirmation_id` (5-min TTL) and returns the exact `total_amount`.
2. If `total_amount > 2000`, `preview_order` sets `requires_high_value_ack: true` and instructs the caller/user to explicitly acknowledge the high-value amount.
3. `place_order` verifies that high-value acknowledgement is explicitly provided and **bound to that exact `confirmation_id` and `total_amount`** before atomically placing the order.
4. Any cart mutation (`cart_version` / `cart_hash` change), expiry, or reuse invalidates the confirmation immediately.

This is **zero-infrastructure, crash-proof, and easy to explain** in the walkthrough. (An optional background updater can persist transitions if needed for SSE streaming later.)

---

## 8. Guardrail Enforcement Points

| Guardrail | `search_restaurants` / `get_menu` | `add_to_cart` | `preview_order` | `place_order` |
|---|---|---|---|---|
| Authenticated `userId` | Required | Required | Required | Required |
| Closed restaurant (`is_open = false`) | Marked clearly / filterable | **BLOCKED (422)** | **BLOCKED (422)** | **BLOCKED (422)** |
| Dietary restriction (`veg`, `jain`, `eggetarian`, `nonveg`) | Optional filter | **BLOCKED (422)** | **Re-checked** | **Re-checked** |
| Allergen exclusion (`allergens[]`) | Optional filter | **BLOCKED (422)** | **Re-checked** | **Re-checked** |
| **Budget Rule A:** User-defined `budget_limit` | Informational | **BLOCKED (422)** if subtotal > limit | **Re-checked (never silently exceeded)** | **Re-checked** |
| **Budget Rule B:** High-value order (`> ₹2,000`) | — | — | Sets `requires_high_value_ack: true` | **Requires explicit ack bound to `confirmation_id` + `total_amount`** |
| Confirmation ID (valid, owner, unexpired, unused) | — | — | Issues new ID | **Required + atomic lock** |
| Cart integrity (`version` + `cart_hash`) | — | Increments `version` | Captures `version` + `cart_hash` | **Must match exactly** |

**Dietary Compatibility Rules (Verified Against Dataset):**
- `veg`: allows only `veg_type === 'veg'` (2,032 dishes).
- `jain`: allows only `jain_friendly === true` (768 dishes; all are `veg_type === 'veg'`).
- `eggetarian`: allows `veg_type === 'veg'` or `'egg'` (2,225 dishes; never `'nonveg'`).
- `nonveg`: allows `veg`, `egg`, and `nonveg` (all 3,000 dishes).

*Note:* Budget Rule A (user-defined `budget_limit`) and Budget Rule B (`> ₹2,000` high-value threshold) are enforced **independently** — e.g. a user with `budget_limit: 5000` ordering `₹2,400` passes Rule A but still requires high-value acknowledgement under Rule B.

---

## 9. Production Deployment Architecture

```
Browser / Reviewer
       │
       ▼
  Vercel (Next.js Frontend)
  ENV: NEXT_PUBLIC_API_URL=https://<render-app>.onrender.com
       │
       │ HTTPS + Authorization: Bearer
       ▼
  Render (Express Backend + /mcp + Genie Agent)
  ENV: DATABASE_URL, GEMINI_API_KEY, CORS_ORIGIN, CONFIRMATION_TTL_SECONDS
       │
       │ TLS PostgreSQL
       ▼
  Neon PostgreSQL
  Seeded once with 120 restaurants + 3,000 dishes (exact IDs preserved)
```

External MCP clients connect directly to: `https://<render-app>.onrender.com/mcp` with header `Authorization: Bearer <token>`.
