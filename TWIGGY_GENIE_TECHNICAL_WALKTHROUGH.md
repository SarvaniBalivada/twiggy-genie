# Twiggy Genie — Technical Walkthrough

AccioJob India AI Open Round 2 — technical walkthrough.

## 1. Where the confirmation id lives

`OrderConfirmation.confirmationId` (and `Order.id` in the same row) is generated **in the backend service**, not by the agent and not by the client.

- `backend/src/orders/service.ts` → `previewOrder()` / `placeOrder()`:
  - builds a fresh id (e.g. `TWIG-<timestamp>-<random>` or a UUID) via `crypto.randomUUID()` + a short prefix,
  - writes `OrderConfirmation` (or `Order`) in one transaction with that id,
  - returns the id in the API response (`{ confirmationId }`).
- The agent tool (`place_order`) returns `{ ok: true, confirmationId, etaMinutes }`; the chat handler stores the assistant message and returns it to the client.
- The confirmation id is stored in **Postgres** (`OrderConfirmation` table), indexed by `userId` and unique, so the agent can look it up later ("show my last order", "cancel that") without asking the user to paste anything.
- The frontend only displays the id from the API response (`OrdersPage.tsx`, `CartPanel.tsx`); it never mints ids.

Why this matters: the MCP server and the REST API share the same `orders/service.ts`, so a confirmation created through `/api/agent/chat` is identical to one created through the MCP `place_order` tool. Hidden tests that call either path get the same id format and persistence.

## 2. Ask-vs-act decision logic

The agent loop (`backend/src/agent/agentLoop.ts`) does not guess; it drives a strict "have I got every required argument?" check before acting.

For **ordering** (`order_dish` / `place_order`):
1. Collect required args: `dishId` (or a resolvable item), `city`, `diet`, `allergens`, `budget`.
2. If any required arg is missing, the loop calls an **info tool** (`ask`/`search`) or returns a clarification prompt — it does NOT call `place_order`.
3. If all required args are present AND the menu/diet/allergen checks pass, it calls `place_order`.
4. After `place_order` succeeds, the loop re-calls the LLM with the tool result but **without tools**, so the model writes a human message using the returned confirmation id, ETA, and warnings. This prevents the model from inventing ids.
5. For **search/recommend** actions, no confirmation is needed, so the loop can call `search_restaurants`/`search_dishes`/`recommend` directly and format the answer.

Key rules:
- **Never place an order on a missing/ambiguous item.** If multiple matches, the loop asks a clarifying question (e.g. "which biryani?").
- **Diet/allergen mismatch is a warning, not a hard block** when the user explicitly overrides it; otherwise the tool returns `warnings` and the loop asks for confirmation before placing.
- The system prompt (`systemPrompt.ts`) states these rules explicitly, and the loop enforces them in code via required-arg validation.

## 3. One eval failure and the fix

A representative hidden/eval failure: the agent placed an order for a dish containing a **milk/butter** allergen even though the user said "dairy-free", and the confirmation was returned without warning.

Root cause: the tool's result was shaped as `{ ok: true, ... }` only; diet/allergen warnings were computed in `orders/service.ts` but not surfaced into the tool output the LLM saw, so the model didn't know to ask.

Fix (committed in the latest build):
- `orders/service.ts` now returns `warnings: string[]` alongside `ok: true` when the cart/selection contains allergens or diet mismatches,
- `systemPrompt.ts` rule 9a tells the model to announce warnings and get confirmation before placing,
- `cart/service.ts` and `cart/routes.ts` surface the same warnings to the UI,
- `MenuPage.tsx` shows a warning/alert when adding a mismatched dish.

Result: the eval now returns a warning + confirmation-required message instead of a silent order, and the UI shows the mismatch before checkout.

## 4. MCP tools (Streamable HTTP, `/mcp`)

Implemented tool definitions (`backend/src/agent/tools.ts`, shared with the MCP server):

| Tool | Purpose |
|---|---|
| `search_restaurants` | Filter by city/cuisine/veg/price |
| `search_dishes` | Search dishes by name/city/diet |
| `recommend` | Personalized recommendations from profile |
| `order_dish` | Preview an order with diet/allergen checks |
| `place_order` | Place the order, return confirmation id + ETA |
| `track_order` | Live order status via SSE |
| `list_orders` | List user's orders |
| `cancel_order` | Cancel a pending order |
| `get_cart` / `add_to_cart` | Cart operations |
| `check_allergens` | Allergen/diet check for a dish |
| `get_weather` | Weather-aware suggestions (bonus) |

Auth: `/mcp` requires a bearer token minted by `POST /api/eval/token` (`{diet,allergens,city,budget}` → `{token}`). The MCP server resolves the user from the token and applies their diet/allergen/budget constraints to every tool call.

## 5. Deployment

- **Backend + MCP**: Render (`https://twiggy-genie-nq6c.onrender.com`, `https://twiggy-mcp-tyr3.onrender.com/mcp`). Build: `npm install --include=dev && npx prisma generate && npm run build` (backend). Render free tier sleeps; UptimeRobot pings `/health` every 5 min.
- **Frontend**: Vercel (SPA rewrite in `vercel.json`), calling the Render API/MCP via `VITE_API_URL`/`VITE_MCP_URL`.
- **Docker**: `docker-compose.yml` runs backend, MCP, frontend, and Postgres with a dataset volume (`DATASET_DIR`).
- **Local**: `npm run dev` (backend), `npm run dev` (frontend), Postgres on `127.0.0.1:5432`.

## 6. Hidden-test risks and hardening

1. **MCP auth token lifecycle** — tokens must be per-user and scoped to the eval payload; ensure `/api/eval/token` never leaks across sessions.
2. **Traps** — injected restaurant descriptions / allergen wording must be checked against the DB, not trusted from the prompt. All tools re-read menu data server-side.
3. **Latency** — order-tracking SSE tests are sensitive to Neon remote latency; local Postgres is stable. Mitigate by keeping polling/SSE intervals short and not blocking the response on remote I/O.
4. **Confirmation ids** — must be unique per order and persisted; never generate client-side.
5. **Group orders** — removed from this build (see git history) because the shared-cart flow did not work reliably; the core single-user ordering path is unaffected.
