import { spawnSync } from "child_process";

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

async function rpc(token: string, id: number, method: string, params: any = {}) {
  const res = await fetch(MCP_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const text = await res.text();
  const m = text.match(/data:\s*(\{[\s\S]*\})/);
  const raw = JSON.parse(m ? m[1] : text);
  if (raw.error) return { error: raw.error.message || JSON.stringify(raw.error) };
  return raw.result;
}

function text(result: any): any {
  const t = result?.content?.find((c: any) => c.type === "text")?.text;
  return t ? JSON.parse(t) : t;
}

function runInspector(token: string, method: string, toolName?: string, toolArgs?: Record<string, any>) {
  const parts = ["npx", "--yes", "@modelcontextprotocol/inspector@latest", "--cli", "--server-url", MCP_URL, "--header", `"Authorization: Bearer ${token}"`, "--method", method, "--format", "json", "-q"];
  if (toolName) parts.push("--tool-name", toolName);
  if (toolArgs) {
    for (const [k, v] of Object.entries(toolArgs)) parts.push("--tool-arg", `${k}=${v}`);
  }
  const cmd = parts.join(" ");
  return spawnSync(cmd, { shell: true, encoding: "utf-8", timeout: 180000 });
}

async function main() {
  const token = await getAuthToken({ diet: "veg", allergens: ["peanut"], city: "Mumbai", budget: 100000 });

  // ---- Raw JSON-RPC MCP client (independent implementation) ----
  const init = await rpc(token, 1, "initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "twiggy-raw-mcp-client", version: "1.0.0" },
  });
  check("raw client initialize", !!init?.serverInfo || !!init?.capabilities, JSON.stringify(init).slice(0, 120));

  const list = await rpc(token, 2, "tools/list", {});
  const names = (list?.tools || []).map((t: any) => t.name);
  const required = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"];
  check("raw client lists all 8 required tools", required.every((n) => names.includes(n)), `count=${names.length}`);

  const search = text(await rpc(token, 3, "tools/call", { name: "search_restaurants", arguments: { city: "Mumbai", dish: "biryani", diet: "veg", allergens: ["peanut"], maxPrice: 300, limit: 8 } }));
  const dish = search?.dishes?.find((d: any) => d.vegType === "veg" && !(d.allergens || []).some((a: string) => a.toLowerCase() === "peanut"));
  check("raw client search_restaurants returns a safe dish", !!dish, dish ? `dish=${dish.id} ${dish.name}` : JSON.stringify(search).slice(0, 160));
  if (!dish) {
    process.exit(1);
  }

  const menu = text(await rpc(token, 4, "tools/call", { name: "get_menu", arguments: { restaurantId: dish.restaurantId, diet: "veg", allergens: ["peanut"] } }));
  check("raw client get_menu returns dishes", Array.isArray(menu?.dishes) && menu.dishes.length > 0, `count=${menu?.dishes?.length}`);

  const added = text(await rpc(token, 5, "tools/call", { name: "add_to_cart", arguments: { dishId: dish.id, quantity: 2 } }));
  check("raw client add_to_cart works", !!added && !added.error, added?.error || `qty=${added?.items?.find((i: any) => i.dishId === dish.id)?.quantity}`);

  const cart = text(await rpc(token, 6, "tools/call", { name: "view_cart", arguments: {} }));
  check("raw client view_cart reflects cart", cart.itemCount === 2, `items=${cart.itemCount} total=₹${cart.total}`);

  const preview = text(await rpc(token, 7, "tools/call", { name: "preview_order", arguments: {} }));
  check("raw client preview_order returns confirmationId", !!preview?.confirmationId, `total=₹${preview?.total}`);

  const placed = text(await rpc(token, 8, "tools/call", { name: "place_order", arguments: { confirmationId: preview.confirmationId } }));
  check("raw client place_order works", !!placed?.order, placed?.error || `order=${placed.order?.id}`);

  const tracked = text(await rpc(token, 9, "tools/call", { name: "track_order", arguments: { orderId: placed.order.id } }));
  check("raw client track_order works", tracked?.order?.id === placed.order.id && tracked.order.status === "PLACED", `status=${tracked.order?.status}`);

  const cancelled = text(await rpc(token, 10, "tools/call", { name: "cancel_order", arguments: { orderId: placed.order.id } }));
  check("raw client cancel_order works", cancelled?.order?.status === "CANCELLED", `status=${cancelled.order?.status}`);

  // ---- MCP Inspector CLI (official client) ----
  const inspList = runInspector(token, "tools/list");
  let inspTools: string[] = [];
  try {
    inspTools = JSON.parse(inspList.stdout).result.tools.map((t: any) => t.name);
  } catch {}
  check("Inspector CLI tools/list works", inspList.status === 0 && inspTools.length >= 8, `exit=${inspList.status} count=${inspTools.length}`);

  const inspCart = runInspector(token, "tools/call", "view_cart", {});
  let inspCartParsed: any = null;
  try {
    inspCartParsed = JSON.parse(inspCart.stdout).result.content[0].text;
    inspCartParsed = JSON.parse(inspCartParsed);
  } catch {}
  check("Inspector CLI tools/call view_cart works", inspCart.status === 0 && inspCartParsed?.itemCount !== undefined, `exit=${inspCart.status}`);

  console.log(failures === 0 ? "\nALL EXTERNAL MCP (RAW CLIENT + INSPECTOR) CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});