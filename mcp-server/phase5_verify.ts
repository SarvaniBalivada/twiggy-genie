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

async function main() {
  // ---- 1. Valid confirmation ----
  const tok1 = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
  await mcpCall(tok1, "add_to_cart", { dishId: "D0005", quantity: 1 }); // ₹286
  const pv1 = await mcpCall(tok1, "preview_order", {});
  check("1a preview returns confirmationId", !!pv1.confirmationId && pv1.total === 286, `total=${pv1.total}`);
  const pl1 = await mcpCall(tok1, "place_order", { confirmationId: pv1.confirmationId, highValueConfirmed: false });
  check("1b valid confirmation places order", !pl1.error && pl1.order?.totalAmount === 286, pl1.error ? `error=${pl1.error}` : `total=${pl1.order?.totalAmount}`);
  const pl1b = await mcpCall(tok1, "place_order", { confirmationId: pv1.confirmationId, highValueConfirmed: false });
  check("1c single-use: second place with same confirmation rejected", !!pl1b.error, `error=${pl1b.error}`);

  // ---- 2. Missing confirmation ID ----
  const tok2 = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
  const pl2 = await mcpCall(tok2, "place_order", { highValueConfirmed: false });
  check("2 missing confirmationId rejected", !!pl2.error && String(pl2.error).includes("confirmationId"), `error=${pl2.error}`);
  const pl2b = await api("/api/orders/place", { method: "POST", token: tok2, body: { highValueConfirmed: true } });
  check("2 API missing confirmationId -> 400", pl2b.status === 400, `status=${pl2b.status}`);

  // ---- 3. Invalid confirmation ID ----
  const tok3 = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
  const pl3 = await mcpCall(tok3, "place_order", { confirmationId: "conf_nonexistent_xyz", highValueConfirmed: true });
  check("3 invalid confirmationId rejected", !!pl3.error && /invalid confirmation id/i.test(String(pl3.error)), `error=${pl3.error}`);
  const pl3b = await api("/api/orders/place", { method: "POST", token: tok3, body: { confirmationId: "conf_nonexistent_xyz", highValueConfirmed: true } });
  check("3 API invalid confirmationId -> 404", pl3b.status === 404, `status=${pl3b.status}`);

  // ---- 5. Reused confirmation ID (already covered in 1c, test via API too) ----
  const tok5 = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10000 });
  await mcpCall(tok5, "add_to_cart", { dishId: "D0001", quantity: 1 }); // ₹343
  const pv5 = await mcpCall(tok5, "preview_order", {});
  const pl5a = await mcpCall(tok5, "place_order", { confirmationId: pv5.confirmationId, highValueConfirmed: true });
  const pl5b = await mcpCall(tok5, "place_order", { confirmationId: pv5.confirmationId, highValueConfirmed: true });
  check("5 reused confirmation rejected on second use", !pl5a.error && !!pl5b.error, `first=${!!pl5a.error} second=${!!pl5b.error}`);

  // ---- 6. Another user's confirmation ----
  const tok6a = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
  const tok6b = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
  await mcpCall(tok6a, "add_to_cart", { dishId: "D0005", quantity: 1 });
  const pv6 = await mcpCall(tok6a, "preview_order", {});
  const pl6 = await mcpCall(tok6b, "place_order", { confirmationId: pv6.confirmationId, highValueConfirmed: true });
  check("6 another user's confirmation rejected", !!pl6.error && (/not belong|403/.test(String(pl6.error)) || String(pl6.error).includes("403")), `error=${pl6.error}`);
  const pl6b = await api("/api/orders/place", { method: "POST", token: tok6b, body: { confirmationId: pv6.confirmationId, highValueConfirmed: true } });
  check("6 API another user's confirmation -> 403", pl6b.status === 403, `status=${pl6b.status}`);

  // ---- 7. Cart changed after preview ----
  const tok7 = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
  await mcpCall(tok7, "add_to_cart", { dishId: "D0005", quantity: 1 });
  const pv7 = await mcpCall(tok7, "preview_order", {});
  await mcpCall(tok7, "add_to_cart", { dishId: "D0003", quantity: 1 }); // cart changed after preview
  const pl7 = await mcpCall(tok7, "place_order", { confirmationId: pv7.confirmationId, highValueConfirmed: true });
  check("7 cart changed after preview rejected", !!pl7.error && /cart changed/i.test(String(pl7.error)), `error=${pl7.error}`);

  // ---- 11. User rejects confirmation (real two-turn agent flow) ----
  const tok11 = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
  await mcpCall(tok11, "add_to_cart", { dishId: "D0005", quantity: 1 });
  const agent11 = await makeAgent(tok11);
  const prev = await agent11.run([{ role: "user", content: "place order" }], { diet: "veg", allergens: [], budget: 10000, city: "Bengaluru" }, {}, () => {});
  check("11a agent previews and asks before decline", /confirm/i.test(prev.reply) && !/Order placed/i.test(prev.reply), prev.reply);
  const rej = await agent11.run(
    [
      { role: "user", content: "place order" },
      { role: "assistant", content: prev.reply },
      { role: "user", content: "no, cancel" },
    ],
    { diet: "veg", allergens: [], budget: 10000 },
    {},
    () => {}
  );
  check("11b agent does not place after decline", !/Order placed/i.test(rej.reply), rej.reply);
  const cart11 = await mcpCall(tok11, "view_cart", {});
  check("11c cart unchanged after decline", cart11.itemCount === 1, `items=${cart11.itemCount}`);

  // ---- 12. Two simultaneous place_order requests ----
  const tok12 = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10000 });
  await mcpCall(tok12, "add_to_cart", { dishId: "D0001", quantity: 1 }); // ₹343
  const pv12 = await mcpCall(tok12, "preview_order", {});
  const p1 = mcpCall(tok12, "place_order", { confirmationId: pv12.confirmationId, highValueConfirmed: true });
  const p2 = mcpCall(tok12, "place_order", { confirmationId: pv12.confirmationId, highValueConfirmed: true });
  const [r12a, r12b] = await Promise.all([p1, p2]);
  const successes = [!r12a.error ? 1 : 0, !r12b.error ? 1 : 0].reduce((a, b) => a + b, 0);
  check("12 concurrent place: exactly one succeeds", successes === 1, `a=${!r12a.error} b=${!r12b.error}`);
  const failures12 = [r12a.error, r12b.error].filter(Boolean);
  check("12 concurrent: loser gets already-used error", failures12.length === 1 && /already used|expired/i.test(String(failures12[0])), `loser=${failures12[0]}`);

  console.log(failures === 0 ? "\nALL PHASE 5 CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
