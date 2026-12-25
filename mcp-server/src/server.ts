import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { AsyncLocalStorage } from "async_hooks";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { authenticateMCP, MCPUser } from "./auth/middleware";
import { toolHandlers } from "./tools/registry";
import { commerceClient, setAuthToken } from "./tools/apiClient";
import { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

dotenv.config();

const PORT = parseInt(process.env.PORT || "4001", 10) || 4001;

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

// Request-scoped context for MCP auth
const mcpContext = new AsyncLocalStorage<{ user: MCPUser; token: string }>();

// Tool input schemas (Zod)
const schemas = {
  search_restaurants: z.object({
    city: z.string().optional(),
    cuisine: z.string().optional(),
    minRating: z.number().optional(),
    maxPriceBand: z.number().optional(),
    vegetarian: z.boolean().optional(),
    // Dish discovery: when set, searches dishes by name across restaurants instead of restaurants.
    dish: z.string().optional(),
    diet: z.string().optional(),
    allergens: z.array(z.string()).optional(),
    maxPrice: z.number().optional(),
    spiceLevel: z.number().min(0).max(5).optional(),
    page: z.number().optional(),
    limit: z.number().optional(),
  }),
  get_menu: z.object({
    restaurantId: z.string(),
    diet: z.string().optional(),
    allergens: z.array(z.string()).optional(),
  }),
  add_to_cart: z.object({
    dishId: z.string(),
    quantity: z.number().int().positive().optional(),
  }),
  view_cart: z.object({}),
  remove_from_cart: z.object({
    dishId: z.string(),
  }),
  update_cart_quantity: z.object({
    dishId: z.string(),
    quantity: z.number().int().nonnegative(),
  }),
  clear_cart: z.object({}),
  preview_order: z.object({
    budget: z.number().int().nonnegative().optional(),
  }),
  place_order: z.object({
    confirmationId: z.string(),
    highValueConfirmed: z.boolean().optional(),
    budget: z.number().int().nonnegative().optional(),
  }),
  track_order: z.object({
    orderId: z.string(),
  }),
  cancel_order: z.object({
    orderId: z.string(),
  }),
  list_orders: z.object({}),
  // Address tools for the AI waiter conversation flow.
  list_addresses: z.object({}),
  get_default_address: z.object({}),
};

const toolDefinitions = [
  { name: "search_restaurants", description: "Search restaurants by city, cuisine, rating, price band, or vegetarian availability. Pass 'dish' to search for dishes by name across restaurants." },
  { name: "get_menu", description: "Get a restaurant's menu, optionally filtered by dietary preferences and allergens." },
  { name: "add_to_cart", description: "Add a dish to the user's cart." },
  { name: "view_cart", description: "View the user's current cart with subtotal and total." },
  { name: "remove_from_cart", description: "Remove a dish from the user's cart." },
  { name: "update_cart_quantity", description: "Update the quantity of a dish in the user's cart. Set quantity to 0 to remove." },
  { name: "clear_cart", description: "Clear all items from the user's cart." },
  { name: "preview_order", description: "Generate an order preview with confirmation ID. Required before placing an order." },
  { name: "place_order", description: "Place an order using a valid confirmation ID from preview_order." },
  { name: "track_order", description: "Track an order by ID." },
  { name: "cancel_order", description: "Cancel an order by ID." },
  { name: "list_orders", description: "List the current user's orders with status, total, and restaurant." },
  { name: "list_addresses", description: "List the user's saved delivery addresses (id, label, address, city, latitude, longitude, isDefault)." },
  { name: "get_default_address", description: "Get the user's default delivery address, if any." },
];

function createServer(): McpServer {
  const server = new McpServer({
    name: "twiggy-genie-mcp",
    version: "1.0.0",
  });

  for (const def of toolDefinitions) {
    const handler = toolHandlers[def.name as keyof typeof toolHandlers];
    if (!handler) continue;
    server.registerTool(def.name, {
      description: def.description,
      inputSchema: schemas[def.name as keyof typeof schemas],
    }, async (args: any, _extra: any): Promise<CallToolResult> => {
      const ctx = mcpContext.getStore();
      if (!ctx) {
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: "Unauthorized: no context" }) }] };
      }
      setAuthToken(ctx.token);
      try {
        return await handler(ctx.user, args) as CallToolResult;
      } catch (err: any) {
        return { isError: true, content: [{ type: "text", text: JSON.stringify({ error: err.message || String(err) }) }] };
      }
    });
  }
  return server;
}

function handleMcpRequest(req: any, res: any) {
  return mcpContext.run({ user: (req as any).mcpUser, token: (req as any).mcpToken }, async () => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport();
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
}

app.post("/mcp", async (req, res, next) => {
  const user = authenticateMCP(req.headers.authorization);
  if (!user) {
    return res.status(401).json({ error: "Missing or invalid Authorization header. Use: Bearer <token>" });
  }
  (req as any).mcpUser = user;
  (req as any).mcpToken = req.headers.authorization?.slice(7) ?? "";
  handleMcpRequest(req, res).catch(next);
});

app.get("/mcp", async (req, res, next) => {
  const user = authenticateMCP(req.headers.authorization);
  if (!user) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }
  (req as any).mcpUser = user;
  (req as any).mcpToken = req.headers.authorization?.slice(7) ?? "";
  handleMcpRequest(req, res).catch(next);
});

app.delete("/mcp", async (req, res, next) => {
  const user = authenticateMCP(req.headers.authorization);
  if (!user) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }
  (req as any).mcpUser = user;
  (req as any).mcpToken = req.headers.authorization?.slice(7) ?? "";
  handleMcpRequest(req, res).catch(next);
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "twiggy-mcp-server" });
});

app.listen(PORT, () => {
  console.log(`Twiggy MCP Server listening on http://localhost:${PORT}`);
  console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
});

export { app };
