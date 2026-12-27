# Proposed Folder Structure — Twiggy Genie

A clean, modular, monorepo-style layout that separates frontend, backend, and evaluation while staying small and easy for a CSE student to navigate and explain in a 20-minute walkthrough.

> **Note:** This structure is **proposed only**. No source files or packages have been created yet.

```text
twiggy-genie/
├── data/
│   ├── 1797832421911-twiggy_genie_v1.zip   # Original dataset archive (never modified)
│   └── extracted/
│       └── twiggy_genie_v1/                # Extracted canonical JSON/CSV/README/intents
│           ├── README.md
│           ├── restaurants.json
│           ├── restaurants.csv
│           ├── dishes.json
│           ├── dishes.csv
│           └── intents.json
│
├── backend/                                # Node.js + Express + TypeScript (Render)
│   ├── package.json
│   ├── tsconfig.json
│   ├── drizzle.config.ts
│   ├── .env.example
│   └── src/
│       ├── index.ts                        # Server bootstrap & port listen
│       ├── app.ts                          # Express app, CORS, JSON parser, route mounting
│       ├── config/
│       │   └── env.ts                      # Zod-validated environment variables
│       ├── db/
│       │   ├── index.ts                    # PostgreSQL pool + Drizzle client
│       │   ├── schema.ts                   # Drizzle table definitions & indexes
│       │   └── seed.ts                     # Idempotent seed (120 restaurants, 3,000 dishes, demo users)
│       ├── middleware/
│       │   ├── auth.middleware.ts          # Bearer token lookup (hashes token -> req.user)
│       │   ├── error.middleware.ts         # Centralized error -> HTTP JSON mapper
│       │   └── validate.middleware.ts      # Zod request validation helper
│       ├── services/                       # ★ SHARED COMMERCE SERVICE LAYER (REST + MCP + Agent)
│       │   ├── auth.service.ts             # Register, login, token mint/revoke, eval token
│       │   ├── profile.service.ts          # Read/update diet, allergens, city, coords, budget
│       │   ├── restaurant.service.ts       # Search restaurants & menus (exact IDs R001/D0001)
│       │   ├── cart.service.ts             # View/add/update/remove/clear cart + versioning
│       │   ├── order.service.ts            # preview_order, atomic place_order, track, cancel
│       │   ├── guardrails.service.ts       # Diet, allergen, budget, closed, high-value checks
│       │   ├── eta.service.ts              # Haversine travel time + prep_minutes
│       │   └── order-simulator.service.ts  # Deterministic status progression from placed_at
│       ├── tools/                          # ★ SINGLE TOOL CONTRACT FOR BOTH MCP & AGENT
│       │   ├── tool-schemas.ts             # Zod schemas for all 8 required tools
│       │   └── tool-handlers.ts            # Dispatcher calling services/ with bound userId
│       ├── mcp/
│       │   ├── server.ts                   # Registers the exact 8 MCP tools via @modelcontextprotocol/sdk
│       │   └── transport.ts                # Streamable HTTP handler mounted at /mcp
│       ├── agent/
│       │   ├── gemini.client.ts            # Simple direct Gemini API client (@google/genai)
│       │   ├── system-prompt.ts            # Safety rules, profile injection, untrusted-data framing
│       │   ├── agent.service.ts            # Bounded multi-turn tool loop + trace/latency/token capture
│       │   └── conversation.service.ts     # Persist conversations & messages in Postgres
│       ├── routes/
│       │   ├── health.routes.ts            # GET /api/health
│       │   ├── auth.routes.ts              # /api/auth/* and POST /api/eval/token
│       │   ├── profile.routes.ts           # /api/profile
│       │   ├── restaurant.routes.ts        # /api/restaurants/*
│       │   ├── cart.routes.ts              # /api/cart/*
│       │   ├── order.routes.ts             # /api/orders/*
│       │   └── agent.routes.ts             # /api/agent/*
│       ├── utils/
│       │   ├── crypto.ts                   # scrypt password hashing, SHA-256, confirmation IDs
│       │   ├── errors.ts                   # AppError class with stable error codes
│       │   └── cities.ts                   # Fallback city-center coordinates (handles unknown cities like Jabalpur)
│       └── tests/
│           ├── guardrails.test.ts          # Unit tests for diet, allergen, budget, closed rules
│           ├── orders-race.test.ts         # Concurrency & confirmation-reuse tests
│           └── mcp-client.test.ts          # End-to-end test via official MCP client SDK
│
├── frontend/                               # Next.js (App Router) + React + TS + Tailwind (Vercel)
│   ├── package.json
│   ├── tsconfig.json
│   ├── next.config.ts
│   ├── tailwind.config.ts
│   ├── .env.example
│   └── src/
│       ├── app/
│       │   ├── layout.tsx                  # Warm off-white theme, deep navy typography, coral accents
│       │   ├── page.tsx                    # Genie Chat Workspace (main landing experience)
│       │   ├── login/page.tsx              # Auth (login / register)
│       │   ├── restaurants/page.tsx        # Browse & filter 120 restaurants
│       │   ├── restaurants/[id]/page.tsx   # Restaurant menu + add to cart
│       │   ├── orders/page.tsx             # Order history
│       │   ├── orders/[id]/page.tsx        # Order tracking & cancel
│       │   └── profile/page.tsx            # Diet, allergens, city, budget + MCP token panel
│       ├── components/
│       │   ├── Navbar.tsx                  # Clean top navigation with live cart badge
│       │   ├── ChatPanel.tsx               # Multi-turn conversation & input bar
│       │   ├── ToolTrace.tsx               # Collapsible tool-call trace cards
│       │   ├── CartSidebar.tsx             # Live synced cart + preview trigger
│       │   ├── OrderConfirmModal.tsx       # Confirmation ID, total, ETA, expiry, high-value warning
│       │   ├── RestaurantCard.tsx          # Clean restaurant card (no clutter/excess effects)
│       │   └── DishRow.tsx                 # Dish item with veg/jain/spice/allergen badges
│       └── lib/
│           ├── api.ts                      # Typed fetch wrapper attaching Bearer token
│           ├── auth-context.tsx            # Client auth state & profile loader
│           └── types.ts                    # Shared response types
│
├── eval/                                   # M6 Reproducible Evaluation Framework
│   ├── run_eval.ts                         # Runs ≥25 (up to 40) intents end-to-end
│   ├── evaluators.ts                       # Deterministic constraint & expectation checkers
│   └── reports/                            # Generated JSON + Markdown eval summaries
│
├── DATASET_ANALYSIS.md                     # Phase 1 deliverable
├── REQUIREMENTS.md                         # Phase 1 deliverable
├── ARCHITECTURE.md                         # Phase 1 deliverable
├── PROPOSED_FOLDER_STRUCTURE.md            # Phase 1 deliverable
├── IMPLEMENTATION_ROADMAP.md               # Phase 1 deliverable
├── SECURITY_RISK_ANALYSIS.md               # Phase 1 deliverable
└── README.md                               # Final project docs & walkthrough guide (later phase)
```

### Why This Structure Works Well
- **Zero duplicated logic:** `src/services/` holds all business rules; `src/tools/` wraps them once and serves both `src/mcp/` and `src/agent/`.
- **Easy walkthrough:** You can trace any request in 3 hops: `route/mcp → tool-handler → service → db`.
- **Clean deployment:** `backend/` deploys directly to Render (`Root Directory: backend`), `frontend/` deploys directly to Vercel (`Root Directory: frontend`), and no complex Turborepo/workspace tooling is needed.
