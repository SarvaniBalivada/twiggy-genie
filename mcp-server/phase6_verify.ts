import { GenieAgent } from "../genie-frontend/src/agent/agent";
import { MCPClient } from "../genie-frontend/src/services/mcpClient";
import { createRequire } from "module";
import path from "path";

const API = "http://localhost:4000";
const MCP_URL = "http://localhost:4001/mcp";
const REPO = path.resolve("..");
const require = createRequire(path.join(REPO, "backend\\package.json"));
const { PrismaClient } = require("@prisma/client") as { PrismaClient: any };
const db = new PrismaClient();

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

async function register(email: string, username: string) {
  const r = await api("/api/auth/register", { method: "POST", body: { email, username, password: "password123" } });
  if (r.status !== 201 || !r.body.token) throw new Error(`register failed: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.token;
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

const profile = { diet: "veg", allergens: [], budget: 100000 };

async function placeOrder(token: string, dishId: string) {
  await mcpCall(token, "add_to_cart", { dishId, quantity: 1 });
  const pv = await mcpCall(token, "preview_order", {});
  if (pv.error) throw new Error(`preview failed: ${pv.error}`);
  const pl = await mcpCall(token, "place_order", { confirmationId: pv.confirmationId, highValueConfirmed: false });
  if (pl.error) throw new Error(`place failed: ${pl.error}`);
  return pl.order;
}

async function setStatus(id: string, status: string) {
  await db.order.update({ where: { id }, data: { status } });
}

async function main() {
  const stamp = Date.now();
  const tokenA = await register(`a6_${stamp}@example.com`, `userA6_${stamp}`);
  const tokenB = await register(`b6_${stamp}@example.com`, `userB6_${stamp}`);
  const tokenC = await register(`c6_${stamp}@example.com`, `userC6_${stamp}`);

  const agentA = await makeAgent(tokenA);
  const agentB = await makeAgent(tokenB);
  const agentC = await makeAgent(tokenC);

  // 1. Track a freshly placed PLACED order (status pinned so the 6s simulator tick can't flake the assertion)
  const order1 = await placeOrder(tokenA, "D0005"); // ₹286
  await setStatus(order1.id, "PLACED");
  const t1 = await agentA.run([{ role: "user", content: `track order ${order1.id}` }], profile, {}, () => {});
  check("1 track PLACED order shows id/status/total", t1.reply.includes(order1.id) && /PLACED/.test(t1.reply) && t1.reply.includes("₹286"), t1.reply.replace(/\n/g, " | "));

  // 1b. Real status simulator advances a placed order
  const orderSim = await placeOrder(tokenA, "D0001");
  await new Promise((r) => setTimeout(r, 10000));
  const tSim = await agentA.run([{ role: "user", content: `track order ${orderSim.id}` }], profile, {}, () => {});
  check("1b simulator advances PLACED order", !/PLACED/.test(tSim.reply) && /ACCEPTED|PREPARING|OUT_FOR_DELIVERY|DELIVERED/.test(tSim.reply), tSim.reply.replace(/\n/g, " | "));

  // 2. Status transitions via direct DB (simulator-equivalent)
  await setStatus(order1.id, "PREPARING");
  const t2 = await agentA.run([{ role: "user", content: `track order ${order1.id}` }], profile, {}, () => {});
  check("2 track PREPARING order", t2.reply.includes(order1.id) && /PREPARING/.test(t2.reply), t2.reply.replace(/\n/g, " | "));

  await setStatus(order1.id, "OUT_FOR_DELIVERY");
  const t3 = await agentA.run([{ role: "user", content: `track order ${order1.id}` }], profile, {}, () => {});
  check("3 track OUT_FOR_DELIVERY order", t3.reply.includes(order1.id) && /OUT_FOR_DELIVERY/.test(t3.reply), t3.reply.replace(/\n/g, " | "));

  // 3. Cannot cancel DELIVERED
  await setStatus(order1.id, "DELIVERED");
  const c1 = await agentA.run([{ role: "user", content: `cancel order ${order1.id}` }], profile, {}, () => {});
  check("4 cancel DELIVERED refused", /Could not cancel/.test(c1.reply) && !/has been cancelled/.test(c1.reply), c1.reply.replace(/\n/g, " | "));
  const stillDelivered = await db.order.findUnique({ where: { id: order1.id } });
  check("4b DELIVERED order not cancelled", stillDelivered?.status === "DELIVERED", stillDelivered?.status);

  // 4. Cancel an eligible PLACED order
  const order2 = await placeOrder(tokenA, "D0001"); // ₹343
  const c2 = await agentA.run([{ role: "user", content: `cancel order ${order2.id}` }], profile, {}, () => {});
  check("5 cancel PLACED order succeeds", /cancelled/i.test(c2.reply) && !/Could not cancel/.test(c2.reply), c2.reply.replace(/\n/g, " | "));
  const cancelled = await db.order.findUnique({ where: { id: order2.id } });
  check("5b order2 status CANCELLED in DB", cancelled?.status === "CANCELLED", cancelled?.status);
  const t5 = await agentA.run([{ role: "user", content: `track order ${order2.id}` }], profile, {}, () => {});
  check("5c track CANCELLED order", t5.reply.includes(order2.id) && /CANCELLED/.test(t5.reply), t5.reply.replace(/\n/g, " | "));

  // 5. Other users' orders are not trackable/cancellable
  const order3 = await placeOrder(tokenB, "D0005");
  const t6 = await agentA.run([{ role: "user", content: `track order ${order3.id}` }], profile, {}, () => {});
  check("6 cannot track another user's order", /Could not track/.test(t6.reply) && !/Total:/.test(t6.reply), t6.reply.replace(/\n/g, " | "));
  const c6 = await agentA.run([{ role: "user", content: `cancel order ${order3.id}` }], profile, {}, () => {});
  check("6b cannot cancel another user's order", /Could not cancel/.test(c6.reply), c6.reply.replace(/\n/g, " | "));
  const stillPlaced = await db.order.findUnique({ where: { id: order3.id } });
  check("6b' other user's order still PLACED", stillPlaced?.status === "PLACED", stillPlaced?.status);

  // 6. Multiple orders require clarification, then ID-based action works
  const order4 = await placeOrder(tokenC, "D0005");
  const order5 = await placeOrder(tokenC, "D0001");
  const t7 = await agentC.run([{ role: "user", content: "track my order" }], profile, {}, () => {});
  check(
    "7 multi-order track asks which order",
    /Which one/i.test(t7.reply) && t7.reply.includes(order4.id) && t7.reply.includes(order5.id),
    t7.reply.replace(/\n/g, " | ")
  );
  const c7 = await agentC.run([{ role: "user", content: `cancel order ${order4.id}` }], profile, {}, () => {});
  check("7b cancel with explicit ID after clarification works", /cancelled/i.test(c7.reply) && !/Could not cancel/.test(c7.reply), c7.reply.replace(/\n/g, " | "));

  await db.$disconnect();
  console.log(failures === 0 ? "\nALL PHASE 6 E2E CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});