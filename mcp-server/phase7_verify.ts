import http from "http";
import { GenieAgent } from "../genie-frontend/src/agent/agent";
import { MCPClient } from "../genie-frontend/src/services/mcpClient";
import { chatCompletion } from "../genie-frontend/src/agent/llmClient";

const API = "http://localhost:4000";
const MCP_URL = "http://localhost:4001/mcp";
const MOCK_PORT = 4100;
const ERR_PORT = 4101;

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

// ---- Streaming mock LLM (tool call then final answer) ----
function startStreamingMock() {
  let reqCount = 0;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      reqCount++;
      const messages = (() => { try { return JSON.parse(body).messages || []; } catch { return []; } })();
      const hasTool = messages.some((m: any) => m.role === "tool");
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      if (!hasTool) {
        // First turn: emit a content token + a tool call split across chunks
        res.write('data: {"choices":[{"delta":{"content":"Checking "},"index":0}]}\n\n');
        res.write('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"view_cart"}}]},"index":0}]}\n\n');
        res.write('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{}"}}]},"index":0}]}\n\n');
        res.write('data: {"choices":[{"delta":{},"finish_reason":"tool_calls","index":0}]}\n\n');
      } else {
        res.write('data: {"choices":[{"delta":{"content":"Your "},"index":0}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"cart is empty."},"index":0}]}\n\n');
        res.write('data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}]}\n\n');
      }
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  return new Promise<{ server: http.Server; close: () => void }>((resolve) => {
    server.listen(MOCK_PORT, () => resolve({ server, close: () => server.close() }));
  });
}

// ---- 500 mock LLM ----
function startErrorMock() {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: { message: "simulated provider failure" } }));
    });
  });
  return new Promise<{ server: http.Server; close: () => void }>((resolve) => {
    server.listen(ERR_PORT, () => resolve({ server, close: () => server.close() }));
  });
}

async function main() {
  // ---- 1. Direct LLM client: streaming content + tool call parsing ----
  const mock = await startStreamingMock();
  process.env.VITE_LLM_BASE_URL = `http://localhost:${MOCK_PORT}/v1`;
  const tokens: string[] = [];
  const r1 = await chatCompletion({
    apiKey: "mock-key",
    baseUrl: `http://localhost:${MOCK_PORT}/v1`,
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: "view cart" }],
    tools: [{ type: "function", function: { name: "view_cart", description: "view", parameters: { type: "object", properties: {} } } }],
    onToken: (t) => tokens.push(t),
  });
  check("LLM client streaming: content tokens emitted", tokens.join("") === "Checking ", `tokens=${JSON.stringify(tokens)}`);
  check("LLM client streaming: tool call reassembled", r1.toolCalls.length === 1 && r1.toolCalls[0].name === "view_cart" && JSON.stringify(r1.toolCalls[0].args) === "{}", JSON.stringify(r1.toolCalls));
  mock.close();

  // ---- 2. Direct LLM client: error handling ----
  const errMock = await startErrorMock();
  let threw500 = false;
  try {
    await chatCompletion({ apiKey: "mock-key", baseUrl: `http://localhost:${ERR_PORT}/v1`, model: "gpt-4o-mini", messages: [{ role: "user", content: "hi" }], tools: [] });
  } catch (e: any) {
    threw500 = /HTTP 500/.test(e.message) && /simulated provider failure/.test(e.message);
  }
  check("LLM client: HTTP 500 throws with provider message", threw500);
  let threwKey = false;
  try {
    await chatCompletion({ apiKey: "", baseUrl: `http://localhost:${ERR_PORT}/v1`, model: "gpt-4o-mini", messages: [{ role: "user", content: "hi" }], tools: [] });
  } catch (e: any) {
    threwKey = /API key is not configured/.test(e.message);
  }
  check("LLM client: missing API key throws", threwKey);
  errMock.close();

  // ---- 3. Agent LLM path: streaming mock drives tool call + tool result + final answer ----
  const mock2 = await startStreamingMock();
  process.env.VITE_LLM_BASE_URL = `http://localhost:${MOCK_PORT}/v1`;
  const tok = await getAuthToken({ diet: "veg", allergens: [], city: "Mumbai", budget: 100000 });
  await fetch(`${API}/api/cart/${tok}` as any).catch(() => {});
  const mcp = new MCPClient("http://localhost:4001");
  mcp.setToken(tok);
  const agent = new GenieAgent(mcp, "mock-key");
  const streamed: string[] = [];
  const r2 = await agent.run([{ role: "user", content: "show my cart" }], { diet: "veg", allergens: [], city: "Mumbai", budget: 100000 }, { items: [], total: 0, itemCount: 0 }, () => {}, (t) => streamed.push(t));
  check("Agent LLM path: mode is llm", r2.mode === "llm", `mode=${r2.mode}`);
  check("Agent LLM path: view_cart tool executed", r2.toolCalls.some((t) => t.name === "view_cart"), `tools=${r2.toolCalls.map((t) => t.name).join(",")}`);
  check("Agent LLM path: final reply uses tool result", /cart is empty/i.test(r2.reply), r2.reply);
  check("Agent LLM path: streaming tokens delivered", streamed.join("").includes("Checking") && streamed.join("").includes("cart is empty"), `streamed=${JSON.stringify(streamed)}`);
  mock2.close();

  // ---- 4. Agent fallback on LLM error (500) ----
  const errMock2 = await startErrorMock();
  process.env.VITE_LLM_BASE_URL = `http://localhost:${ERR_PORT}/v1`;
  const tok2 = await getAuthToken({ diet: "veg", allergens: [], city: "Mumbai", budget: 100000 });
  const mcp2 = new MCPClient("http://localhost:4001");
  mcp2.setToken(tok2);
  const agent2 = new GenieAgent(mcp2, "mock-key");
  await fetch("http://localhost:4001/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${tok2}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "add_to_cart", arguments: { dishId: "D0005", quantity: 1 } } }) });
  const r3 = await agent2.run([{ role: "user", content: "place order" }], { diet: "veg", allergens: [], city: "Mumbai", budget: 100000 }, { items: [{ dishId: "D0005", quantity: 1 }], total: 286, itemCount: 1 }, () => {});
  check("Agent fallback: mode is offline", r3.mode === "offline", `mode=${r3.mode}`);
  check("Agent fallback: reason reported", !!r3.fallbackReason, r3.fallbackReason || "");
  check("Agent fallback: asks for confirmation, does not place", !/Order placed/i.test(r3.reply) && /confirm/i.test(r3.reply), r3.reply);
  errMock2.close();

  // ---- 5. Complete conversation via offline fallback (all 7 steps) ----
  process.env.VITE_LLM_BASE_URL = "";
  const tok3 = await getAuthToken({ diet: "veg", allergens: ["peanut"], city: "Mumbai", budget: 100000 });
  const mcp3 = new MCPClient("http://localhost:4001");
  mcp3.setToken(tok3);
  const agent3 = new GenieAgent(mcp3, "");
  const profile = { diet: "veg", allergens: ["peanut"], city: "Mumbai", budget: 100000 };
  const cart = { items: [], total: 0, itemCount: 0 };
  const steps = [
    "I'm vegetarian and allergic to peanuts. Find spicy biryani under ₹300.",
    "Show me the available options.",
    "Add two of the first one.",
    "Add one lassi.",
    "Show my order.",
    "Yes, confirm.",
    "Where is my order?",
  ];
  const replies: string[] = [];
  const msgs: any[] = [];
  for (const s of steps) {
    msgs.push({ role: "user", content: s });
    const r = await agent3.run(msgs, profile, cart, () => {});
    msgs.push({ role: "assistant", content: r.reply });
    replies.push(r.reply);
  }
  check("Conv step1: finds spicy biryani options", /found \d+ dish/i.test(replies[0]) && /biryani/i.test(replies[0]), replies[0].slice(0, 60));
  check("Conv step2: re-presents options", /available options/i.test(replies[1]), replies[1].slice(0, 60));
  check("Conv step3: adds two of first", /Added 2 ×/i.test(replies[2]), replies[2]);
  check("Conv step4: adds a lassi", /Added 1 × .*Lassi/i.test(replies[3]), replies[3]);
  check("Conv step5: shows order preview", /order preview/i.test(replies[4]) && /Total:/i.test(replies[4]), replies[4].slice(0, 80));
  check("Conv step6: places the order", /Order placed/i.test(replies[5]) && /Order ID:/i.test(replies[5]), replies[5]);
  check("Conv step7: tracks the order", /Status:\s*PLACED/i.test(replies[6]), replies[6].slice(0, 80));

  console.log(failures === 0 ? "\nALL PHASE 7 CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});