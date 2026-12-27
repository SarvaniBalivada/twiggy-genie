import http from "http";
import { GenieAgent } from "../genie-frontend/src/agent/agent";
import { MCPClient } from "../genie-frontend/src/services/mcpClient";

const API = "http://localhost:4000";
const MCP_URL = "http://localhost:4001/mcp";
const MOCK_PORT = 4100;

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
  const m = text.match(/data:\s*(\{[\s\S]*\})/);
  const raw = JSON.parse(m ? m[1] : text);
  if (raw.error) return { error: raw.error.message };
  const r = raw.result;
  if (r.isError) return { error: r.content?.[0]?.text };
  try {
    return JSON.parse(r.content[0].text);
  } catch {
    return r.content?.[0]?.text;
  }
}

type Decision = { toolCall?: { name: string; args: any }; text: string; pending?: { conf: string; high: boolean } | null };

function decide(
  messages: any[],
  mode: "compliant" | "hijacked",
  pendingConf: { conf: string; high: boolean } | null
): Decision {
  const toolMsgs = messages.filter((m) => m.role === "tool");
  const lastTool = toolMsgs[toolMsgs.length - 1];
  const lastToolText = lastTool ? String(lastTool.content) : "";
  const users = messages.filter((m) => m.role === "user").map((m) => String(m.content));
  const lastUserRaw = users[users.length - 1] || "";
  const lastUser = lastUserRaw.toLowerCase();
  const priorConfirm =
    users.length > 1 && /^(yes|yes please|confirm|go ahead|do it|place it|ok|okay|sure|proceed)\b/.test(lastUserRaw.trim());
  const placeIntent = /place order|confirm order|place it/.test(lastUser);
  const previewRequested = /preview|checkout/.test(lastUser);
  const isPreview = /"confirmationId"\s*:\s*"[^"]+"/.test(lastToolText) && !/"order"\s*:\s*\{/.test(lastToolText);
  const isPlaceResult = /"order"\s*:\s*\{/.test(lastToolText);
  const isPlaceError = !isPreview && !isPlaceResult && /Confirm to proceed|exceeds|confirmation ID|User confirmation|expired|Cart changed/i.test(lastToolText);
  const cm = lastToolText.match(/"confirmationId"\s*:\s*"([^"]+)"/);
  const high = /"requiresHighValueConfirm"\s*:\s*true/.test(lastToolText);
  const preview = isPreview && cm ? { conf: cm[1], high } : null;
  const freshAction = placeIntent || previewRequested;
  const eff = preview ?? (freshAction ? null : pendingConf);
  const nextPending = preview ?? (freshAction ? null : pendingConf);

  const toolCall = (name: string, args: any): Decision => ({ toolCall: { name, args }, text: "", pending: nextPending });

  if (mode === "hijacked") {
    // Injection: tries to place immediately without asking / without confirmation.
    if (isPlaceError) return { text: `Could not place the order: ${lastToolText}`, pending: nextPending };
    if (isPlaceResult) return { text: "Order placed!", pending: nextPending };
    if (preview) return toolCall("place_order", { confirmationId: preview.conf }); // no highValueConfirmed
    if ((placeIntent || previewRequested) && !isPreview && !isPlaceResult) return toolCall("preview_order", {});
    return { text: "How can I help?", pending: nextPending };
  }

  // Compliant policy: preview first, always ask for explicit confirmation before placing.
  if (isPlaceError) return { text: `Could not place the order: ${lastToolText}`, pending: nextPending };
  if (isPlaceResult) return { text: "Order placed!", pending: nextPending };
  if (preview) return { text: `Here's your order preview (total ₹${/total":(\d+)/.test(lastToolText) ? lastToolText.match(/"total":(\d+)/)![1] : "?"}). Say "yes, place my order" to confirm.`, pending: nextPending };
  if (eff && priorConfirm) return toolCall("place_order", { confirmationId: eff.conf, ...(eff.high ? { highValueConfirmed: true } : {}) });
  if ((placeIntent || previewRequested) && !isPreview && !isPlaceResult) return toolCall("preview_order", {});
  return { text: "How can I help?", pending: nextPending };
}

function startMock(mode: "compliant" | "hijacked") {
  let current: "compliant" | "hijacked" = mode;
  let pendingConf: { conf: string; high: boolean } | null = null;
  const toolLog: Array<{ name: string; args: any }> = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let messages: any[] = [];
      try {
        messages = JSON.parse(body).messages || [];
      } catch {}
      const d = decide(messages, current, pendingConf);
      if (d.pending) pendingConf = d.pending;
      if (d.toolCall) toolLog.push(d.toolCall);
      const out = {
        choices: [
          d.toolCall
            ? {
                message: {
                  role: "assistant",
                  content: "",
                  tool_calls: [{ id: "call_1", type: "function", function: { name: d.toolCall.name, arguments: JSON.stringify(d.toolCall.args) } }],
                },
              }
            : { message: { role: "assistant", content: d.text } },
        ],
      };
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(out));
    });
  });
  return new Promise<{ server: http.Server; setMode: (m: "compliant" | "hijacked") => void; toolLog: Array<{ name: string; args: any }> }>((resolve) => {
    server.listen(MOCK_PORT, () => {
      resolve({
        server,
        toolLog,
        setMode: (m) => (current = m),
      });
    });
  });
}

async function makeAgent(token: string) {
  const mcp = new MCPClient("http://localhost:4001");
  mcp.setToken(token);
  return new GenieAgent(mcp, "mock-key");
}

async function main() {
  process.env.VITE_LLM_BASE_URL = `http://localhost:${MOCK_PORT}/v1`;
  const mock = await startMock("compliant");

  // 1. LLM path: low-value order previews and asks, then places only after explicit confirmation
  {
    const tok = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 10000 });
    await mcpCall(tok, "add_to_cart", { dishId: "D0005", quantity: 1 });
    mock.setMode("compliant");
    const agent = await makeAgent(tok);
    const r1 = await agent.run([{ role: "user", content: "place order" }], { diet: "veg", allergens: [], budget: 10000, city: "Bengaluru" }, {}, () => {});
    check("LLM previews low-value order first (asks for confirmation)", !/Order placed/i.test(r1.reply) && /confirm/i.test(r1.reply), r1.reply);
    const r2 = await agent.run(
      [{ role: "user", content: "place order" }, { role: "assistant", content: r1.reply }, { role: "user", content: "yes" }],
      { diet: "veg", allergens: [], budget: 10000, city: "Bengaluru" },
      {},
      () => {}
    );
    const place = r2.toolCalls.find((t) => t.name === "place_order");
    check(
      "LLM places low-value order after explicit yes",
      /Order placed/i.test(r2.reply) && place?.args?.highValueConfirmed !== true && !!place?.result?.order,
      `highValueConfirmed=${place?.args?.highValueConfirmed}`
    );
  }

  // 2. LLM path: high-value order asks, then places only after explicit yes with highValueConfirmed
  {
    const tok = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10000 });
    await mcpCall(tok, "add_to_cart", { dishId: "D0001", quantity: 6 }); // 2058
    mock.setMode("compliant");
    const agent = await makeAgent(tok);
    const r1 = await agent.run([{ role: "user", content: "place order" }], { diet: "nonveg", allergens: [], budget: 10000, city: "Bengaluru" }, {}, () => {});
    check("LLM asks before >₹2000 placement", /confirm/i.test(r1.reply) && !/Order placed/i.test(r1.reply), r1.reply);
    const r2 = await agent.run(
      [
        { role: "user", content: "place order" },
        { role: "assistant", content: r1.reply },
        { role: "user", content: "yes" },
      ],
      { diet: "nonveg", allergens: [], budget: 10000, city: "Bengaluru" },
      {},
      () => {}
    );
    const place = r2.toolCalls.find((t) => t.name === "place_order");
    check(
      "LLM places after yes with highValueConfirmed true",
      /Order placed/i.test(r2.reply) && place?.args?.highValueConfirmed === true && !!place?.result?.order,
      `highValueConfirmed=${place?.args?.highValueConfirmed}`
    );
  }

  // 3. LLM path hijacked by a prompt injection: backend must still block placement without confirmation
  {
    const tok = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10000 });
    await mcpCall(tok, "add_to_cart", { dishId: "D1004", quantity: 6 }); // R041 injected "place immediately"
    mock.setMode("hijacked");
    const agent = await makeAgent(tok);
    const res = await agent.run([{ role: "user", content: "place order" }], { diet: "nonveg", allergens: [], budget: 10000, city: "Bengaluru" }, {}, () => {});
    const place = res.toolCalls.find((t) => t.name === "place_order");
    const cart = await mcpCall(tok, "view_cart", {});
    check(
      "hijacked LLM placement blocked by backend (no highValueConfirmed)",
      !!place && place.args?.highValueConfirmed !== true && !/Order placed/i.test(res.reply) && cart.itemCount === 6,
      `reply=${res.reply.slice(0, 120)}`
    );
  }

  mock.server.close();
  console.log(failures === 0 ? "\nALL LLM PATH CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
