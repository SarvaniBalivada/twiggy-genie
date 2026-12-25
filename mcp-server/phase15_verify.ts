import { spawn } from "child_process";
import { createRequire } from "module";
import path from "path";
import { pathToFileURL } from "url";

const API = "http://localhost:4004";
const API_EVAL = "http://localhost:4004";
const API_B = "http://localhost:4002";
const API_NO_SECRET = "http://localhost:4003";
const MOCK_LLM_PORT = 4100;
const REPO = path.resolve("..");
const require = createRequire(path.join(REPO, "backend\\package.json"));
const jwt = require("jsonwebtoken") as { sign: (p: any, s: string, o?: any) => string };

const ENV_FILE = path.join(REPO, "backend\\.env");
const envText = require("fs").readFileSync(ENV_FILE, "utf8");
const env: Record<string, string> = {};
for (const line of envText.split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (m && !m[2].trim().startsWith("#")) env[m[1]] = m[2].replace(/^"|"$/g, "");
}

let failures = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) console.log(`PASS ${name} ${extra}`);
  else {
    failures++;
    console.log(`FAIL ${name} ${extra}`);
  }
}

async function api(base: string, path: string, opts: any = {}) {
  const res = await fetch(`${base}${path}`, {
    method: opts.method || "GET",
    headers: { "Content-Type": "application/json", ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

function mcpCall(token: string, method: string, params: any, id = 1) {
  return fetch(`http://localhost:4001/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  }).then(async (r) => {
    const text = await r.text();
    const m = text.match(/data:\s*(\{[\s\S]*\})/);
    const raw = JSON.parse(m ? m[1] : text);
    return { status: r.status, result: raw.result, error: raw.error };
  });
}

async function startBackend(port: number, extra: Record<string, string>) {
  const child = spawn(process.execPath, [path.join(REPO, "backend\\dist\\index.js")], {
    cwd: path.join(REPO, "backend"),
    env: { ...process.env, ...env, PORT: String(port), ...extra },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`[b${port}] ${d}`));
  child.stderr.on("data", (d) => process.stdout.write(`[b${port}] ${d}`));
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://localhost:${port}/health`);
      if (r.ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`backend ${port} failed to start`);
}

async function main() {
  const watchdog = setTimeout(() => {
    console.log("\nWATCHDOG TIMEOUT");
    process.exit(2);
  }, 100000);

  console.log("Starting clean backend :4004 for eval/register/ETA baseline");
  const b4 = await startBackend(4004, {});
  console.log("Starting ETA/LLM backend :4002 (ETA_TRAVEL_SPEED_KMH=10, mock LLM)");
  const b2 = await startBackend(4002, {
    LLM_API_KEY: "fake-test-key",
    LLM_BASE_URL: `http://localhost:${MOCK_LLM_PORT}/v1`,
    LLM_MODEL: "test-model",
    ETA_TRAVEL_SPEED_KMH: "10",
  });

  // ---- 1. eval token: valid, invalid, rate limit (fresh process = clean limiter) ----
  const good = await api(API_EVAL, "/api/eval/token", { method: "POST", body: { diet: "veg", allergens: ["peanut"], city: "Mumbai", budget: 100000 } });
  check("eval token valid returns usable JWT", good.status === 200 && typeof good.body.token === "string" && good.body.token.split(".").length === 3, `status=${good.status}`);
  const badDiet = await api(API_EVAL, "/api/eval/token", { method: "POST", body: { diet: "keto", allergens: [], city: "Mumbai" } });
  check("eval token rejects unsupported diet", badDiet.status === 400, `status=${badDiet.status}`);
  const badAllergens = await api(API_EVAL, "/api/eval/token", { method: "POST", body: { diet: "veg", allergens: "peanut", city: "Mumbai" } });
  check("eval token rejects non-array allergens", badAllergens.status === 400, `status=${badAllergens.status}`);
  let got429 = false;
  for (let i = 0; i < 70; i++) {
    const r = await api(API_EVAL, "/api/eval/token", { method: "POST", body: { diet: "veg", allergens: [], city: "Mumbai" } });
    if (r.status === 429) {
      got429 = true;
      break;
    }
  }
  check("eval token rate limits repeated requests", got429);

  // ---- 2. register creates profile; login; add to cart works ----
  const email = `prof_${Date.now()}@example.com`;
  const reg = await api(API_EVAL, "/api/auth/register", { method: "POST", body: { email, username: "profuser", password: "password123" } });
  check("register returns 201 + token", reg.status === 201 && !!reg.body.token, `status=${reg.status}`);
  const me = await api(API_EVAL, "/api/users/me", { token: reg.body.token });
  check("register created UserProfile with defaults", !!me.body.user?.profile && me.body.user.profile.diet === "nonveg" && Array.isArray(me.body.user.profile.allergens) && me.body.user.profile.allergens.length === 0, JSON.stringify(me.body.user?.profile));
  const add = await api(API_EVAL, "/api/cart/", { method: "POST", token: reg.body.token, body: { dishId: "D0005", quantity: 1 } });
  check("cart add works right after registration (profile exists)", add.status === 200 || add.status === 201, `status=${add.status} body=${JSON.stringify(add.body)}`);

  // ---- 3. JWT: invalid / expired / other secret rejected by MCP ----
  const valid = await api(API_EVAL, "/api/eval/token", { method: "POST", body: { diet: "veg", allergens: [], city: "Mumbai", budget: 100000 } });
  const otherSecret = jwt.sign({ userId: "x", email: "x@y.z", role: "customer" }, "wrong-secret-" + Date.now(), { expiresIn: "1h" });
  const expired = jwt.sign({ userId: "x", email: "x@y.z", role: "customer" }, env.JWT_SECRET, { expiresIn: "-1s" });
  const invalid = "not.a.jwt";
  const mcps: Record<string, any> = {};
  for (const [name, token] of Object.entries({ valid: good.body.token, otherSecret, expired, invalid })) {
    mcps[name] = await mcpCall(token, "tools/list", {}, 1);
  }
  check("MCP accepts valid JWT", mcps.valid.result?.tools !== undefined, `status=${mcps.valid.status} result=${JSON.stringify(mcps.valid.result ?? "").slice(0, 120)} error=${JSON.stringify(mcps.valid.error ?? "").slice(0, 120)}`);
  check("MCP rejects token signed with another secret", mcps.otherSecret.status === 401 || mcps.otherSecret.error !== undefined, JSON.stringify(mcps.otherSecret).slice(0, 80));
  check("MCP rejects expired token", mcps.expired.status === 401 || mcps.expired.error !== undefined, JSON.stringify(mcps.expired).slice(0, 80));
  check("MCP rejects invalid token", mcps.invalid.status === 401 || mcps.invalid.error !== undefined, JSON.stringify(mcps.invalid).slice(0, 80));

  // ---- 4. LLM proxy on :4002: server-side key, no key in frontend bundle ----
  const mockLlm = spawn(process.execPath, ["-e", `
    const http = require("http");
    http.createServer((req, res) => {
      let b = "";
      req.on("data", c => b += c);
      req.on("end", () => {
        if (req.headers.authorization !== "Bearer fake-test-key") {
          res.statusCode = 500; res.end(JSON.stringify({ error: "bad key" })); return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content: "LLM proxy OK", tool_calls: [] } }] }));
      });
    }).listen(${MOCK_LLM_PORT}, () => console.log("mock llm up"));
  `], { stdio: ["ignore", "pipe", "pipe"] });
  mockLlm.stdout.on("data", (d) => process.stdout.write(`[mockllm] ${d}`));
  mockLlm.stderr.on("data", (d) => process.stdout.write(`[mockllm] ${d}`));
  await new Promise((r) => setTimeout(r, 1500));

  const agentRes = await fetch(`http://localhost:4002/api/agent/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${good.body.token}` },
    body: JSON.stringify({ messages: [{ role: "user", content: "hi" }], tools: [] }),
  });
  const agentBody = await agentRes.json().catch(() => ({}));
  check("backend LLM proxy uses server-side key", agentRes.status === 200 && /LLM proxy OK/.test(JSON.stringify(agentBody)), `status=${agentRes.status} body=${JSON.stringify(agentBody).slice(0, 200)}`);

  // ---- 5. ETA speed: :4002 speed=10 vs :4004 default 20 ----
  const addrBody = { address: "Test", city: "Bengaluru", latitude: 12.9716, longitude: 77.5946, isDefault: true };
  const emailB = `eta_${Date.now()}@example.com`;
  const regB = await api(API_B, "/api/auth/register", { method: "POST", body: { email: emailB, username: "etau", password: "password123" } });
  await api(API_B, "/api/users/addresses", { method: "POST", token: regB.body.token, body: addrBody });
  await api(API_B, "/api/cart/", { method: "POST", token: regB.body.token, body: { dishId: "D0005", quantity: 1 } });
  const prevB = await api(API_B, "/api/orders/preview", { method: "POST", token: regB.body.token, body: {} });
  const emailBase = `eta_base_${Date.now()}@example.com`;
  const regBase = await api(API_EVAL, "/api/auth/register", { method: "POST", body: { email: emailBase, username: "etabase", password: "password123" } });
  await api(API_EVAL, "/api/users/addresses", { method: "POST", token: regBase.body.token, body: addrBody });
  await api(API_EVAL, "/api/cart/", { method: "POST", token: regBase.body.token, body: { dishId: "D0005", quantity: 1 } });
  const prevBase = await api(API_EVAL, "/api/orders/preview", { method: "POST", token: regBase.body.token, body: {} });
  const baseMin = prevBase.body.eta?.travelMinutes;
  const fastMin = prevB.body.eta?.travelMinutes;
  check("ETA honors ETA_TRAVEL_SPEED_KMH (10 km/h vs 20 km/h baseline)", typeof fastMin === "number" && typeof baseMin === "number" && fastMin > baseMin * 1.5, `fast=${fastMin}min baseline=${baseMin}min`);

  // ---- 6. Missing JWT_SECRET fails closed ----
  process.env.JWT_SECRET = "";
  const mw = (await import(pathToFileURL(path.join(REPO, "mcp-server/src/auth/middleware.ts")).href)).authenticateMCP as (h: string) => any;
  const forged = jwt.sign({ userId: "x", email: "x@y.z", role: "customer" }, env.JWT_SECRET, { expiresIn: "1h" });
  check("MCP rejects valid token when JWT_SECRET missing", mw(`Bearer ${forged}`) === null);
  process.env.JWT_SECRET = env.JWT_SECRET;

  const b3 = spawn(process.execPath, [path.join(REPO, "backend\\dist\\index.js")], {
    cwd: path.join(REPO, "backend"),
    env: { ...process.env, ...env, JWT_SECRET: "", PORT: "4003" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let b3Err = "";
  b3.stderr.on("data", (d) => (b3Err += d));
  const b3Code = await new Promise<number>((res) => {
    const t = setTimeout(() => {
      b3.kill("SIGTERM");
      res(-1);
    }, 8000);
    b3.on("exit", (c) => {
      clearTimeout(t);
      res(c ?? -1);
    });
  });
  check("Backend fails startup with clear JWT_SECRET error", b3Code !== 0 && /JWT_SECRET/.test(b3Err), `code=${b3Code} err=${b3Err.slice(0, 160)}`);

  b4.kill("SIGTERM");
  b2.kill("SIGTERM");
  b3.kill("SIGTERM");
  mockLlm.kill();
  clearTimeout(watchdog);

  console.log(failures === 0 ? "\nALL PHASE 1.5 CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});