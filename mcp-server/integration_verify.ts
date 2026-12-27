import { GenieAgent } from "../genie-frontend/src/agent/agent";
import { MCPClient } from "../genie-frontend/src/services/mcpClient";

const API = "http://localhost:4000";
const MCP_URL = "http://localhost:4001/mcp";

let failures = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) console.log(`PASS ${name} ${extra}`);
  else {
    failures++;
    console.log(`FAIL ${name} ${extra}`);
  }
}

async function api(path: string, opts: any = {}) {
  const res = await fetch(`${API}${path}`, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function getAuthToken(body: any) {
  const suf = Date.now().toString(36) + Math.random().toString(36).slice(2);
  const reg = await api("/api/auth/register", {
    method: "POST",
    body: { email: `t_${suf}@example.com`, username: `t_${suf}`, password: "Test1234!" },
  });
  if (reg.status !== 201 && reg.status !== 200) throw new Error(`register failed ${reg.status}`);
  const { token } = reg.body;
  await api("/api/users/profile", {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}` },
    body: { diet: body.diet || "nonveg", allergens: body.allergens || [], city: body.city || "Bengaluru", budget: body.budget ?? 0 },
  });
  return token;
}

async function mcpCall(token: string, name: string, args: any) {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const text = await res.text();
  const match = text.match(/data:\s*(\{[\s\S]*\})/);
  const raw = JSON.parse(match ? match[1] : text);
  if (raw.error) return { error: raw.error.message };
  const result = raw.result;
  if (result.isError) return { error: result.content?.[0]?.text };
  try {
    return JSON.parse(result.content[0].text);
  } catch {
    return result.content?.[0]?.text;
  }
}

async function makeAgent(token: string) {
  const mcp = new MCPClient("http://localhost:4001");
  mcp.setToken(token);
  return new GenieAgent(mcp, "");
}

const profile = { diet: "veg", allergens: [], budget: 10000, city: "Bengaluru" };

// Verifies the displayed preview contains every field Step 2 requires.
function hasCompletePreview(text: string): boolean {
  const checks = [
    /order preview/i.test(text),        // preview header
    /total: ₹\d+/i.test(text),           // total
    /delivery address:/i.test(text),     // delivery address
    /estimated delivery:/i.test(text),   // ETA
    /reply "yes, place my order"/i.test(text), // confirmation request
  ];
  return checks.every(Boolean);
}

async function main() {
  // ---- INTEGRATION 1: full web-app flow via offline agent (search -> add -> preview -> confirm -> place) ----
  const tok1 = await getAuthToken({ ...profile, city: "Bengaluru" });
  const agent1 = await makeAgent(tok1);

  // Discover a safe veg dish via MCP, add through the agent's tool layer
  const search = await mcpCall(tok1, "search_restaurants", { dish: "idli", city: "Bengaluru", diet: "veg", allergens: [], limit: 5 });
  const dish = (search.dishes || [])[0];
  check("INT-1a search finds a dish", !!dish, dish ? dish.name : "none");
  if (!dish) {
    console.log("\nINTEGRATION: SKIPPED (no dish found)");
    process.exit(failures === 0 ? 0 : 1);
  }
  const added = await mcpCall(tok1, "add_to_cart", { dishId: dish.id, quantity: 1 });
  check("INT-1b add to cart via MCP", !added.error, added.error ? added.error : `total=${added.subtotal ?? added.total}`);

  // Ask the agent to show the order (Step 1/2)
  const show = await agent1.run([{ role: "user", content: "show my order" }], profile, {}, () => {});
  check("INT-1c agent previews on 'show my order'", /order preview/i.test(show.reply) && !/Order placed/i.test(show.reply), show.reply.replace(/\n/g, " "));
  check("INT-1d preview display is complete (all Step 2 fields)", hasCompletePreview(show.reply));
  const esc = dish.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  check("INT-1e preview shows dish and price", new RegExp(esc, "i").test(show.reply) && /₹\d+/.test(show.reply));

  // Step 3: user explicitly confirms -> Step 4: place
  const placed = await agent1.run(
    [
      { role: "user", content: "show my order" },
      { role: "assistant", content: show.reply },
      { role: "user", content: "yes, place my order" },
    ],
    profile,
    {},
    () => {}
  );
  check("INT-1f agent places after explicit confirmation", /Order placed/i.test(placed.reply), placed.reply.replace(/\n/g, " "));
  const cartAfter = await mcpCall(tok1, "view_cart", {});
  check("INT-1g cart cleared after successful place", cartAfter.itemCount === 0, `items=${cartAfter.itemCount}`);

  // ---- INTEGRATION 2: cart changed after preview -> agent re-previews, does not place stale order ----
  const tok2 = await getAuthToken({ ...profile, city: "Bengaluru" });
  const agent2 = await makeAgent(tok2);
  await mcpCall(tok2, "add_to_cart", { dishId: dish.id, quantity: 1 });
  const prev2 = await agent2.run([{ role: "user", content: "checkout" }], profile, {}, () => {});
  check("INT-2a agent previews for checkout", /order preview/i.test(prev2.reply) && !/Order placed/i.test(prev2.reply));
  // Modify cart after preview (add another dish)
  const search2 = await mcpCall(tok2, "search_restaurants", { dish: "dosa", city: "Bengaluru", diet: "veg", allergens: [], limit: 5 });
  const dish2 = (search2.dishes || []).find((d: any) => d.id !== dish.id) || (search2.dishes || [])[0];
  if (dish2 && dish2.id !== dish.id) {
    await mcpCall(tok2, "add_to_cart", { dishId: dish2.id, quantity: 1 });
  }
  // User says "yes" but cart changed -> must re-preview and ask, not place stale
  const afterChange = await agent2.run(
    [
      { role: "user", content: "checkout" },
      { role: "assistant", content: prev2.reply },
      { role: "user", content: "yes, place my order" },
    ],
    profile,
    {},
    () => {}
  );
  check("INT-2b cart change after preview: re-preview, no stale place", !/Order placed/i.test(afterChange.reply) && /preview/i.test(afterChange.reply), afterChange.reply.replace(/\n/g, " "));
  // Now confirm the fresh preview and it should place
  const afterChange2 = await agent2.run(
    [
      { role: "user", content: "checkout" },
      { role: "assistant", content: prev2.reply },
      { role: "user", content: "yes, place my order" },
      { role: "assistant", content: afterChange.reply },
      { role: "user", content: "yes" },
    ],
    profile,
    {},
    () => {}
  );
  check("INT-2c fresh preview places after confirm", /Order placed/i.test(afterChange2.reply), afterChange2.reply.replace(/\n/g, " "));

  // ---- INTEGRATION 3: rejection via agent leaves cart intact and allows retry after re-preview ----
  const tok3 = await getAuthToken({ ...profile, city: "Bengaluru" });
  const agent3 = await makeAgent(tok3);
  await mcpCall(tok3, "add_to_cart", { dishId: dish.id, quantity: 1 });
  const prev3 = await agent3.run([{ role: "user", content: "place my order" }], profile, {}, () => {});
  check("INT-3a agent previews before any place", /order preview/i.test(prev3.reply) && !/Order placed/i.test(prev3.reply));
  const decline = await agent3.run(
    [
      { role: "user", content: "place my order" },
      { role: "assistant", content: prev3.reply },
      { role: "user", content: "no thanks" },
    ],
    profile,
    {},
    () => {}
  );
  check("INT-3b agent does not place on decline", !/Order placed/i.test(decline.reply), decline.reply.replace(/\n/g, " "));
  const cart3 = await mcpCall(tok3, "view_cart", {});
  check("INT-3c cart intact after decline", cart3.itemCount === 1, `items=${cart3.itemCount}`);
  // Decline then re-preview and confirm should work
  const prev3b = await agent3.run([{ role: "user", content: "show my order" }], profile, {}, () => {});
  const place3 = await agent3.run(
    [
      { role: "user", content: "show my order" },
      { role: "assistant", content: prev3b.reply },
      { role: "user", content: "yes" },
    ],
    profile,
    {},
    () => {}
  );
  check("INT-3d can place after decline + re-preview", /Order placed/i.test(place3.reply), place3.reply.replace(/\n/g, " "));

  // ---- INTEGRATION 4: cross-layer agreement (agent preview == MCP preview total) ----
  const tok4 = await getAuthToken({ ...profile, city: "Bengaluru" });
  const agent4 = await makeAgent(tok4);
  await mcpCall(tok4, "add_to_cart", { dishId: dish.id, quantity: 2 });
  const pv4 = await mcpCall(tok4, "preview_order", {});
  const show4 = await agent4.run([{ role: "user", content: "checkout" }], profile, {}, () => {});
  const agentTotal = show4.reply.match(/Total:\s*₹(\d+)/)?.[1];
  check("INT-4a agent preview total matches MCP preview", agentTotal === String(pv4.total), `agent=${agentTotal} mcp=${pv4.total}`);
  const placed4 = await agent4.run(
    [
      { role: "user", content: "checkout" },
      { role: "assistant", content: show4.reply },
      { role: "user", content: "confirm order" },
    ],
    profile,
    {},
    () => {}
  );
  check("INT-4b agent places using the MCP preview confirmation", /Order placed/i.test(placed4.reply), placed4.reply.replace(/\n/g, " "));
  const hist4 = await api("/api/orders/history", { token: tok4 });
  check("INT-4c order present in backend history", hist4.status === 200 && hist4.body.orders.length >= 1, `orders=${hist4.body.orders?.length}`);

  console.log(failures === 0 ? "\nALL INTEGRATION CHECKS PASSED" : `\n${failures} INTEGRATION CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
