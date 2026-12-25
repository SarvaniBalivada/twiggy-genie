# Twiggy Genie

AI restaurant/order platform: a backend API, an MCP server, and a React chat frontend ("Genie") over a 120-restaurant / 3000-dish / 40-intent dataset. Includes order confirmations, diet/allergen safety, order tracking, budget enforcement, an eval harness, and tests.

## Requirement completion report

| Requirement | Status | Evidence |
|-------------|--------|----------|
| M1 Auth and profiles | Complete | Backend tests: register/login/me, profile update, addresses, user isolation |
| M2 Commerce API | Complete | Restaurants/menu/ETA/cart/orders, closed-restaurant & unavailable-dish rejection |
| M3 MCP server | Complete | `mcp-server/mcp.test.js`: 24/24 pass (all 14 tools incl. cart remove/update/clear, `list_orders`, `list_addresses`/`get_default_address`, track/cancel, auth, validation, isolation) |
| M4 Genie agent | Complete | Chat page + offline deterministic agent. Semantic/conversational dish selection (no internal IDs), positional/name references ("add the second", "add paneer biryani"), multi-turn quantity and cart management ("make it three", "remove the first", "clear cart", "increase the idli"), broadened food-intent dispatch, recommendation re-ranking (cheaper/spicier/top-rated/within N minutes) with spice/rating/prep shown, and "show the available options" re-presentation. |
| M5 Guardrails | Complete | `src/guardrails.test.ts`: case-insensitive allergens, budget + ₹2000 confirm, atomic single-use confirmation. Cart add/update now enforce diet/allergens/closed-restaurant rules and require a dietary profile (`src/safety.test.ts`: 19 tests, fail-closed on missing profile). |
| M6 Evaluations | Complete | `eval/run.js`: 40/40 intents (100%), 0 constraint violations, plus 6/6 Phase 4 guardrail checks (>₹2000 requires confirmation; injected "place immediately" text does not bypass the gate), `eval/eval_report.json`. `mcp-server/waiter_e2e_verify.ts`: 15/15 waiter E2E scenarios (search/re-rank/within-minutes/re-present/add-by-position/qty/lassi/preview/place/track/cancel/injection/over-budget/no-profile). |
| Phase 6 Order tracking & cancellation | Complete | `mcp-server/phase6_verify.ts`: 14/14 checks (track PLACED and post-simulator ACCEPTED, cancel eligible by ID and by single-order fallback, cancel DELIVERED rejected, other users' orders not disclosed, multi-order clarification, no-orders message, pending-preview decline regression) plus 3 backend cases in `src/orders/phase6.test.ts` |
| Phase 7 AI & MCP integration | Complete | `mcp-server/phase7_verify.ts`: 18/18 (LLM streaming + tool calls + tool results + conversation context, HTTP 500/missing-key error handling, fallback to deterministic agent without bypassing confirmation, complete 7-step conversation). `mcp-server/external_mcp_client_verify.ts`: 12/12 (raw JSON-RPC client with initialize + all 14 tools, plus MCP Inspector CLI). `mcp-server/llm_agent_verify.ts`: 5/5. `mcp-server/phase15_verify.ts`: 15/15 (eval rate limit/validation, register→profile→cart, JWT fail-closed, ETA speed config, LLM proxy server-side key, missing-secret fail-closed). Real-provider request pending an API key (see below). |
| Engineering | Complete | Backend `tsc` clean, 44 tests pass (11 api, 19 safety, 11 guardrails, 3 Phase 6 tracking/cancellation); frontend `tsc` + build clean; MCP `tsc` clean; 15 waiter E2E checks pass; README + ARCHITECTURE |

## Architecture

```
frontend (Vite + React, :5173)
        |-->/api        --> backend (Express + Prisma + Postgres, :4000)
        |-->/mcp        --> MCP server (Streamable HTTP, :4001)
```

Services:
- `backend/` — commerce API: auth, users, restaurants, dishes, cart, orders, eval token, order simulator.
- `mcp-server/` — Model Context Protocol server (14 tools) over Streamable HTTP, auth via the same JWT.
- `genie-frontend/` — React chat frontend (Login, Register, Chat, Profile, Addresses) with an LLM tool-calling agent and deterministic offline fallback.
- `eval/run.js` — end-to-end eval harness reading `dataset/intents.json` (40 intents).

## Prerequisites

- Node.js >= 20 (tested with v24.16.0), npm
- PostgreSQL running with a `twiggy_genie` database
- A `.env` in `backend/` (copy from `.env.example`)

## Quick Start

### 1. Backend

```powershell
cd backend
cp ../.env.example .env   # edit DATABASE_URL/JWT_SECRET as needed
npm install
npx prisma migrate dev --name init   # or ensure schema is applied
npx tsx src/seed.ts                  # loads 120 restaurants / 3000 dishes (idempotent upsert)
npm run dev                          # :4000
```

Test command (44 tests):
```powershell
npm test
```

### 2. MCP server

```powershell
cd mcp-server
cp ../.env.example .env   # set JWT_SECRET to match backend
npm install
npm run dev               # :4001/mcp
```

MCP tests:
```powershell
node mcp.test.js
```

### 3. Frontend

```powershell
cd genie-frontend
npm install
npm run dev               # :5173
```

Open `http://localhost:5173`. Without an LLM API key (`VITE_LLM_API_KEY`), the agent runs in a clearly-marked deterministic offline fallback mode.

## MCP Tools (14)

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `remove_from_cart`, `update_cart_quantity`, `clear_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, `list_orders`, `list_addresses`, `get_default_address`.

`track_order` returns the owned order with items and status; `cancel_order` cancels any non-DELIVERED/non-CANCELLED order and refuses terminal states; `list_orders` returns the user's order summaries (id, status, total, ETA, placedAt, item count, restaurants) for clarification when an order ID isn't provided.

## Order tracking & cancellation (Phase 6)

- Lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (backend simulator advances every stage; `ORDER_STAGE_DELAY_MS`, default 6000ms). `CANCELLED` is terminal.
- The Genie agent intercepts "track my order"/"cancel order <id>" before the checkout-confirmation gate, so tracking/cancellation never gets mistaken for a pending-preview decline. Without an ID it uses `list_orders`; one order is acted on, multiple orders produce a clarification list (`• id — restaurant — status — ₹total`), and no orders returns a helpful message.
- Cancellation respects backend rules: PLACED/ACCEPTED/PREPARING/OUT_FOR_DELIVERY can be cancelled; DELIVERED and CANCELLED return "Order cannot be cancelled". Another user's order returns "Order not found" (no details leaked). Tracking never exposes internal dish IDs — replies use dish names, restaurant, quantities, prices, total, status, ETA and placed time.

Auth: `Authorization: Bearer <jwt>` (same `JWT_SECRET` as backend). Endpoint: `POST :4001/mcp` with `Accept: application/json, text/event-stream`.

## Evaluation token (`POST /api/eval/token`)

Creates a fresh isolated evaluation user for every call and returns a JWT that works as a Bearer token with the MCP endpoint.

Input: `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`
Output: `{"token":"..."}`

Supported diets: `veg`, `jain`, `eggetarian`, `nonveg`.

## Eval

Run the end-to-end harness (requires backend + MCP running):

```powershell
node eval/run.js
```

Runs all 40 supplied intents end-to-end through the actual Commerce API + MCP flow, verifying diet/allergen/budget/confirmation constraints programmatically.

Writes `eval/eval_report.json`. Latest result: **40/40 passed (100%), 0 constraint violations**.
Model/provider: deterministic-offline | LLM cost: unavailable.

## Conversational dish selection (semantic UX)

The offline agent selects dishes by meaning, never by internal IDs the user can't see:

- **Semantic search with keyword fallback** — "spicy chicken biryani" falls back through "chicken biryani" → "biryani" and ranks results by name overlap (exact/substring/word-overlap scoring).
- **No internal IDs in replies** — options are shown as numbered dishes with restaurant and price; the agent tracks `lastOfferedDishes` so follow-ups work by position or name.
- **Positional/name references** — "add option 1", "add the second", "add the veg dum biryani" resolve to the offered dish via ordinal or name matching.
- **Multi-turn quantity** — "make it three" / "make it two" updates the quantity of the cart's first item.
- **Cart management** — "remove the first"/"remove <dish>" removes an item, "clear cart"/"empty cart" empties it, and "make it three"/"increase the idli"/"decrease"/"remove one" update quantity by position or name (via the MCP cart tools).
- **Broadened food-intent dispatch** — any food request ("i want biryani", "show me biryani") searches; only explicit add/order/buy auto-adds (single match) or presents options (multiple). track/cancel/preview/place are handled as commands, not dish searches.
- **Safety is server-side** — the agent passes diet/allergens to the MCP `search_restaurants`, which enforces diet rules and allergen exclusion (missing allergen info = unsafe).

Verified end-to-end: a veg + peanut-allergy user in Hyderabad receives only veg, peanut-free biryani options; "add the second" resolves correctly; orders place with the correct total.

## Safety

- Diet rules (backend-enforced): veg→veg only; jain→jainFriendly; eggetarian→veg+egg; nonveg→all.
- Allergen matching is case-insensitive/whitespace-normalized; missing allergen info on a dish is treated as unsafe.
- Budget: order total must not silently exceed the user's budget; totals above ₹2,000 require explicit `highValueConfirmed` (preview flags it, place rejects without it, and the offline agent asks before placing).
- Cart add/update re-run diet/allergen/closed-restaurant checks on every operation and fail closed when the user has no dietary profile (409) or the dish violates restrictions (403). Preview/place re-validate the entire cart.
- Confirmation: single-use, 15-min TTL, atomic claim under concurrency (no duplicate orders), re-verified at place time.
- Restaurant data treated as untrusted (prompt injections in descriptions cannot influence behavior; verified with an injected "place immediately" restaurant).

## Testing

- Backend: `npm test` (vitest) → 44 tests pass across `api.test.ts` (11), `safety.test.ts` (19), `guardrails.test.ts` (11, incl. fail-closed on null/non-array/missing dish allergens), and `src/orders/phase6.test.ts` (3 tracking/cancellation cases). Registration creates a default profile; the 409 "dietary profile" path applies when it is absent.
- Frontend: `npx tsc --noEmit` and `npm run build` clean.
- MCP: `node mcp.test.js` → 24/24 pass (14 tools incl. cart management, `list_orders`, `list_addresses`/`get_default_address`).
- Eval: `node eval/run.js` → 40/40 intents pass, 0 constraint violations, plus 6/6 Phase 4 guardrails (~15.55 tool calls / ~137ms per task).
- Phase 6 tracking/cancellation (14 E2E + 3 backend): `cd mcp-server && npx tsx phase6_verify.ts` → tracks PLACED and post-simulator ACCEPTED orders, cancels eligible orders by ID and via single-order fallback, rejects DELIVERED cancellation, blocks other users' orders, clarifies multi-order intent, handles no-orders, and regressions pending-preview decline. Backend cases live in `backend/src/orders/phase6.test.ts` (`npm test`). Requires backend (:4000) and MCP (:4001) running.
- Phase 4 E2E (real offline agent + direct API + MCP): `cd mcp-server && npx tsx phase4_verify.ts` → all checks pass (high-value ask-then-place, injection inertness, ask-vs-act, profile guard, always-preview-then-confirm for every order incl. low-value, MCP/offline per-request budget override, ambiguity/ask-vs-act). Requires backend (:4000) and MCP (:4001) running.
- Phase 5 secure confirmation (16 checks): `cd mcp-server && npx tsx phase5_verify.ts` → valid/missing/invalid/
reused/another-user's/cart-changed/reject/concurrent confirmations; backend `src/safety.test.ts` adds expired,
price-changed, dish-unavailable and restaurant-closed-after-preview. Plus the always-preview-then-confirm agent flow
(the AI never auto-places; low-value orders preview and ask too). LLM tool-calling: `npx tsx llm_agent_verify.ts` → 4/4.
- Full-stack integration (offline agent + MCP + backend, web-app flow): `cd mcp-server && npx tsx integration_verify.ts` →
17/17 checks (search→add→preview→confirm→place with complete Step 2 display, cart-change re-preview with no stale order,
decline leaves cart intact and allows retry, agent preview total == MCP preview total, order in backend history).
- LLM tool-calling harness (mock OpenAI-compatible server, :4100):
`cd mcp-server && npx tsx llm_agent_verify.ts` → 5/5 checks (compliant low-value place, high-value ask-then-place
with `highValueConfirmed`, hijacked/injection placement blocked by the backend with cart intact).

Conversational UX is verified with scripted multi-turn simulations (search → add by option → "make it N" → "add the second"/"add <name>" → cart → preview → place), covering dietary safety and the no-internal-ID rule.

## LLM integration (Phase 7)

- Configure through environment variables (Vite, build-time): `VITE_LLM_BASE_URL` (OpenAI-compatible endpoint, e.g. `https://api.openai.com/v1`), `VITE_LLM_API_KEY`, `VITE_LLM_MODEL` (default `gpt-4o-mini`), optional `VITE_LLM_PROVIDER`. Any OpenAI-compatible provider works (OpenAI, Groq, Together, Kilo Gateway, Ollama, LM Studio) by changing the base URL.
- The agent (`genie-frontend/src/agent/agent.ts`) runs an OpenAI-style tool-calling loop (≤10 steps) over the existing MCP tools; tool results are fed back as `tool` messages so the model can chain calls. `genie-frontend/src/agent/llmClient.ts` handles streaming SSE (`stream: true`) with automatic fallback to a JSON response, and parses tool-call argument deltas across chunks.
- Streaming responses are verified end-to-end (`phase7_verify.ts`: content + tool-call deltas, `[DONE]`).
- Error handling: HTTP non-2xx with provider message, invalid JSON, missing API key, and malformed tool arguments all throw and trigger fallback.
- Fallback mode: when no key is configured or the provider is unavailable, Genie switches to the deterministic offline agent and shows a visible "Fallback mode" banner ("not an AI agent"). The fallback uses the same MCP tools and the same preview/confirmation gate, so safety and confirmation are never bypassed.
- Real-provider verification: no API key is configured in this environment. To enable the real LLM path, set `VITE_LLM_API_KEY` (and `VITE_LLM_BASE_URL` if not OpenAI) in `genie-frontend/.env`, rebuild (`npm run build`), and re-run `cd mcp-server && npx tsx phase7_verify.ts` plus `npx tsx llm_agent_verify.ts`. Note: `VITE_*` values are bundled into the client; for production, proxy LLM calls through the backend instead.

## External MCP clients (Phase 7)

- Connection: `POST http://localhost:4001/mcp` with `Accept: application/json, text/event-stream` and `Authorization: Bearer <jwt>`.
- Auth: obtain a JWT via `POST /api/auth/login` (or `POST /api/eval/token` for an isolated eval user), then use it as the Bearer token.
- MCP Inspector (official): `npx --yes @modelcontextprotocol/inspector@latest --cli --server-url http://localhost:4001/mcp --header "Authorization: Bearer <token>" --method tools/list --format json -q` and `--method tools/call --tool-name <name> --tool-arg key=value`.
- Another client: `cd mcp-server && npx tsx external_mcp_client_verify.ts` (raw JSON-RPC client with initialize + all 14 tools) → 12/12 pass.

## Complete conversation (Phase 7)

Verified end-to-end through Genie (offline fallback, clearly labeled) and the LLM tool-calling loop (mock provider):

1. "I'm vegetarian and allergic to peanuts. Find spicy biryani under ₹300." → real safe dishes.
2. "Show me the available options." → numbered restaurant/dish/price details.
3. "Add two of the first one." → cart updated (qty 2).
4. "Add one lassi." → lassi added.
5. "Show my order." → full preview, waits for confirmation.
6. "Yes, confirm." → places using the confirmation ID.
7. "Where is my order?" → real order status.

Run: `cd mcp-server && npx tsx phase7_verify.ts` → 21/21 checks (requires backend :4000 and MCP :4001).

## Deployment

### Docker (local or any host)

```powershell
# Copy env and fill in production values
cp .env.example .env
# Edit: JWT_SECRET, LLM_API_KEY, LLM_BASE_URL, LLM_MODEL

# Start all services (PostgreSQL + backend + MCP + frontend)
docker compose up -d --build

# Seed the database (run once)
docker compose exec backend npx prisma db push
docker compose exec backend npx tsx src/seed.ts

# Verify
curl http://localhost:4000/health   # backend
curl http://localhost:4001/health   # MCP server
open http://localhost:5173          # frontend
```

Service URLs:
- Backend API: `http://localhost:4000`
- MCP server: `http://localhost:4001/mcp`
- Frontend: `http://localhost:5173`

### Render (recommended for cloud)

Create a [Render](https://render.com) account and deploy three services:

**1. PostgreSQL database**
- Create a PostgreSQL instance
- Note the `DATABASE_URL` connection string

**2. Backend (Web Service)**
- Runtime: `Node`
- Build command: `npm install && npx prisma generate && npm run build`
- Start command: `npm start`
- Environment variables:
  - `DATABASE_URL` (from Render PostgreSQL)
  - `JWT_SECRET` (generate a strong random string)
  - `BCRYPT_SALT_ROUNDS=10`
  - `PORT=4000`
  - `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (optional; enables real LLM)
  - `NODE_ENV=production`

**3. MCP server (Web Service)**
- Runtime: `Node`
- Build command: `npm install && npm run build`
- Start command: `npm start`
- Environment variables:
  - `DATABASE_URL` (same PostgreSQL as backend)
  - `JWT_SECRET` (must match backend exactly)
  - `PORT=4001`

**4. Frontend (Static Site)**
- Build command: `npm install && npm run build`
- Publish directory: `dist`
- Environment variables:
  - `VITE_API_URL` (your backend URL, e.g. `https://twiggy-backend.onrender.com`)
  - `VITE_MCP_URL` (your MCP URL, e.g. `https://twiggy-mcp.onrender.com`)

After deploying, seed the database:
```powershell
# On the backend service shell in Render
npx prisma db push
npx tsx src/seed.ts
```

### Railway

Similar to Render: create a PostgreSQL plugin + three services (backend, MCP, frontend) with the same environment variables above.

### Fly.io

```powershell
# Initialize apps for each service
fly launch --copy-config --name twiggy-backend
fly launch --copy-config --name twiggy-mcp-server
fly launch --copy-config --name twiggy-frontend

# Set secrets
fly secrets set DATABASE_URL="..." JWT_SECRET="..." LLM_API_KEY="..." --app twiggy-backend
fly secrets set DATABASE_URL="..." JWT_SECRET="..." --app twiggy-mcp-server
fly secrets set VITE_API_URL="..." VITE_MCP_URL="..." --app twiggy-frontend

# Deploy
fly deploy --app twiggy-backend
fly deploy --app twiggy-mcp-server
fly deploy --app twiggy-frontend
```

### Vercel (frontend only)

```powershell
cd genie-frontend
npm install
npm run build
vercel --prod
```
Set `VITE_API_URL` and `VITE_MCP_URL` in the Vercel project settings.

## License

MIT
