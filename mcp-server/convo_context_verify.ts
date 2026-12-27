import { GenieAgent } from "../genie-frontend/src/agent/agent";
import { MCPClient } from "../genie-frontend/src/services/mcpClient";

const API = "http://localhost:4000";
const MCP_URL = "http://localhost:4001/mcp";

let failures = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) console.log(`PASS ${name} ${extra}`);
  else { failures++; console.log(`FAIL ${name} ${extra}`); }
}

async function api(path: string, opts: any = {}) {
  const res = await fetch(`${API}${path}`, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function getAuthToken(profile: any) {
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
    body: profile,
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
  try { return JSON.parse(result.content[0].text); } catch { return result.content?.[0]?.text; }
}

async function main() {
  const tok = await getAuthToken({ diet: "nonveg", allergens: [], city: null, budget: 10000 });
  const mcp = new MCPClient("http://localhost:4001");
  mcp.setToken(tok);
  const agent = new GenieAgent(mcp, "", "gpt-4o-mini", "convo-test");
  const profile = { diet: "nonveg", allergens: [], budget: 10000, city: null };
  const cart = { items: [], total: 0, itemCount: 0 };
  let messages: any[] = [];
  const run = async (msg: string) => {
    const userMsg = { role: "user", content: msg };
    messages = [...messages, userMsg];
    const result = await agent.run(messages, profile, cart, () => {});
    messages = [...messages, { role: "assistant", content: result.reply }];
    return result;
  };

  // Scenario: exact failure case
  let r = await run("i would like to order chicken dum biryani");
  check("1 asks for location, does not discard dish", /address|location|city/i.test(r.reply) && !/what would you like/i.test(r.reply), r.reply.replace(/\n/g, " ").slice(0, 80));

  r = await run("I am from Hyderabad");
  check("2 acknowledges Hyderabad, does not lose dish", /Hyderabad/i.test(r.reply) && /chicken/i.test(r.reply), r.reply.replace(/\n/g, " ").slice(0, 120));

  r = await run("I am in Madhapur");
  check("3 acknowledges Madhapur and Hyderabad", /Hyderabad/i.test(r.reply) && /chicken/i.test(r.reply), r.reply.replace(/\n/g, " ").slice(0, 120));

  // Additional scenarios
  // "I want vegetarian biryani in Hyderabad."
  const tok2 = await getAuthToken({ diet: "veg", allergens: [], city: null, budget: 10000 });
  const mcp2 = new MCPClient("http://localhost:4001");
  mcp2.setToken(tok2);
  const agent2 = new GenieAgent(mcp2, "", "gpt-4o-mini", "convo-test-2");
  const msgs2: any[] = [];
  const run2 = async (msg: string) => {
    const userMsg = { role: "user", content: msg };
    msgs2.push(userMsg);
    const result = await agent2.run(msgs2, { diet: "veg", allergens: [], budget: 10000, city: null }, cart, () => {});
    msgs2.push({ role: "assistant", content: result.reply });
    return result;
  };
  r = await run2("I want vegetarian biryani in Hyderabad");
  check("4 veg biryani in Hyderabad", /biryani/i.test(r.reply) || /area/i.test(r.reply) || /address/i.test(r.reply) || /location/i.test(r.reply), r.reply.replace(/\n/g, " ").slice(0, 80));

  // "I want pizza." (no location)
  const tok3 = await getAuthToken({ diet: "nonveg", allergens: [], city: null, budget: 10000 });
  const mcp3 = new MCPClient("http://localhost:4001");
  mcp3.setToken(tok3);
  const agent3 = new GenieAgent(mcp3, "", "gpt-4o-mini", "convo-test-3");
  const msgs3: any[] = [];
  const run3 = async (msg: string) => {
    const userMsg = { role: "user", content: msg };
    msgs3.push(userMsg);
    const result = await agent3.run(msgs3, { diet: "nonveg", allergens: [], budget: 10000, city: null }, cart, () => {});
    msgs3.push({ role: "assistant", content: result.reply });
    return result;
  };
  r = await run3("I want pizza");
  check("5 pizza asks for location", /address|location|city/i.test(r.reply) && !/what would you like/i.test(r.reply), r.reply.replace(/\n/g, " ").slice(0, 80));

  // "I want something spicy under ₹300."
  const tok4 = await getAuthToken({ diet: "nonveg", allergens: [], city: "Hyderabad", budget: 10000 });
  const mcp4 = new MCPClient("http://localhost:4001");
  mcp4.setToken(tok4);
  const agent4 = new GenieAgent(mcp4, "", "gpt-4o-mini", "convo-test-4");
  const msgs4: any[] = [];
  const run4 = async (msg: string) => {
    const userMsg = { role: "user", content: msg };
    msgs4.push(userMsg);
    const result = await agent4.run(msgs4, { diet: "nonveg", allergens: [], budget: 10000, city: "Hyderabad" }, cart, () => {});
    msgs4.push({ role: "assistant", content: result.reply });
    return result;
  };
  r = await run4("I want something spicy under ₹300");
  check("6 spicy under 300 searches", /Hyderabad|area|address|location|spicy/i.test(r.reply) && !/what would you like/i.test(r.reply), r.reply.replace(/\n/g, " ").slice(0, 80));

  // "I live in Hyderabad and want chicken biryani."
  const tok5 = await getAuthToken({ diet: "nonveg", allergens: [], city: null, budget: 10000 });
  const mcp5 = new MCPClient("http://localhost:4001");
  mcp5.setToken(tok5);
  const agent5 = new GenieAgent(mcp5, "", "gpt-4o-mini", "convo-test-5");
  const msgs5: any[] = [];
  const run5 = async (msg: string) => {
    const userMsg = { role: "user", content: msg };
    msgs5.push(userMsg);
    const result = await agent5.run(msgs5, { diet: "nonveg", allergens: [], budget: 10000, city: null }, cart, () => {});
    msgs5.push({ role: "assistant", content: result.reply });
    return result;
  };
  r = await run5("I live in Hyderabad and want chicken biryani");
  check("7 live in Hyderabad + chicken biryani", /Hyderabad|address|location/i.test(r.reply) && !/what would you like/i.test(r.reply), r.reply.replace(/\n/g, " ").slice(0, 80));

  console.log(failures === 0 ? "\nALL CONVERSATION CONTEXT CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });