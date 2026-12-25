# Twiggy Genie Architecture

## Components

### Backend (`backend/`)
Express + TypeScript + Prisma + PostgreSQL on `:4000`.

Data models (Prisma schema `prisma/schema.prisma`):
- `User` — id, email, username, password hash, role, createdAt
- `UserProfile` — diet, allergens (Json), budget, city, one-to-one User
- `DeliveryAddress` — lat/lng/label/isDefault, belongs to User
- `Restaurant` — id, name, city, cuisine, rating, priceBand, lat/lng, isOpen, openHours
- `Dish` — id, restaurantId, name, vegType, jainFriendly, spiceLevel, allergens (Json), price, prepMinutes, isAvailable
- `CartItem` — unique [userId, dishId], quantity
- `Order` — status, totalAmount, deliveryETA, addressSnapshot, belongs to User
- `OrderItem` — belongs to Order + Dish
- `OrderConfirmation` — confirmationId (unique), cartSnapshot (Json), expiresAt (15 min), used, belongs to User

Routes:
- `POST /api/auth/register`, `/api/auth/login`, `GET /api/auth/me`
- `GET/PATCH /api/users/me`, `PATCH /api/users/profile`, `GET/POST/PATCH/DELETE /api/users/addresses*`
- `GET /api/restaurants`, `GET /api/restaurants/:id`, `GET /api/restaurants/:id/menu`
- `GET/POST/PATCH/DELETE /api/cart/*`, `GET /api/cart/validate`
- `POST /api/orders/preview`, `POST /api/orders/place`, `GET /api/orders/history`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`
- `POST /api/eval/token` — isolated eval user + profile, returns JWT

Order flow:
1. `preview_order` validates cart against diet/allergens/availability, creates a single-use `OrderConfirmation` (15-min TTL), invalidates prior unused confirmations, reports budget/₹2000 confirmation flags.
2. `place_order` requires `confirmationId` (+ optional `highValueConfirmed`); atomically claims the confirmation (conditional `used:false→true` update so concurrent callers cannot duplicate), re-verifies ownership/expiry/unused/cart-unchanged/prices/safety/availability/budget, creates `Order` (PLACED) and marks confirmation used, clears cart.
3. Background simulator advances PLACED→ACCEPTED→PREPARING→OUT_FOR_DELIVERY→DELIVERED.

ETA = Haversine distance + default 20 km/h travel + max prep minutes, labeled as an estimate.

### MCP Server (`mcp-server/`)
`@modelcontextprotocol/sdk` v1.10.4 on `:4001/mcp` (Streamable HTTP).

- Per-request `McpServer` + `StreamableHTTPServerTransport` (avoids "Already connected" on shared transports).
- 11 tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `remove_from_cart`, `update_cart_quantity`, `clear_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.
- Bearer auth with the backend's `JWT_SECRET`; forwards the token to the commerce API via request-scoped `AsyncLocalStorage` + axios.
- `place_order` forwards `highValueConfirmed`.

### Frontend (`genie-frontend/`)
Vite + React 18 + Tailwind on `:5173`, proxies `/api` → `:4000` and `/mcp` → `:4001`.

- `AuthContext` — JWT in `localStorage`, axios auth header.
- `GenieAgent` — LLM tool-calling loop (OpenAI-compatible) via `VITE_LLM_BASE_URL`/`VITE_LLM_MODEL`/`VITE_LLM_API_KEY`; deterministic `offlineRun` fallback when no key (clearly marked). The offline agent does semantic dish selection (keyword fallback + name-overlap ranking), tracks offered dishes for positional/name references ("add the second", "add paneer biryani"), handles multi-turn quantity and cart management ("make it three", "remove the first"/"remove <dish>", "clear cart", "increase the idli", "remove one"), and never exposes internal dish IDs to the user.
- `MCPClient` — SSE `data:` line parsing for the Streamable HTTP endpoint.
- Pages: Login, Register, Chat (cart panel, tool trace, order preview/confirm), Profile (diet/allergens/budget/city), Addresses (add/edit/delete/set-default).

## Safety Rules (`dishAllowedByDiet`)

| Diet      | Allowed vegType        |
|-----------|------------------------|
| veg       | veg                    |
| jain      | jainFriendly           |
| eggetarian| veg, egg               |
| nonveg    | all                    |

Allergens: case-insensitive, whitespace-normalized matching (plural/singular treated as equivalent); missing/unknown allergen info on a dish is treated as unsafe. Budget and confirmation rules enforced server-side (cover REST + MCP).

## Eval

`eval/run.js` reads `dataset/intents.json` (40 intents) and runs each end-to-end through the actual Commerce API + MCP flow, verifying diet/allergen/budget/confirmation constraints programmatically.

Latest result: **40/40 passed (100%), 0 constraint violations**, avg 15.3 tool calls/task, avg 258 ms/task.
Model/provider: deterministic-offline | LLM cost: unavailable. Writes `eval/eval_report.json`.

## Environment

See `.env.example` at repo root. Key vars: `DATABASE_URL`, `JWT_SECRET`, `PORT` (4000), `ORDER_STAGE_DELAY_MS`, MCP `PORT` (4001), frontend `VITE_*` (5173).

Docker Compose is present but requires a running Docker daemon; services are normally run directly with `tsx`/`npm run dev`.

## Known limitations

- Offline fallback agent uses keyword matching with semantic name-overlap ranking (not full NLU); with an LLM API key configured, full tool-calling reasoning is used.
- Streaming AI responses are not implemented; replies are returned complete after the tool-calling loop.
- Order status simulator runs in the backend process; a restart leaves in-flight orders at their current status.
