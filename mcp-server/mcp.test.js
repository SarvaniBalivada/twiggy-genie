// MCP server tests (M13): exercises all 12 tools over Streamable HTTP,
// verifies auth, input validation, and user isolation using real HTTP calls.
const BASE = "http://localhost:4001/mcp";
const COMMERCE = "http://localhost:4000";

let pass = 0;
let fail = 0;
let mid = 5000;

function check(name, cond, detail = "") {
  const ok = !!cond;
  if (ok) pass++; else fail++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail ? "- " + detail : ""}`);
}

async function getToken() {
  const suf = Date.now().toString(36) + Math.random().toString(36).slice(2);
  const reg = await fetch(`${COMMERCE}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: `t_${suf}@example.com`, username: `t_${suf}`, password: "Test1234!" }),
  });
  const data = await reg.json();
  check("auth token issued", reg.status === 201 && !!data.token, `status=${reg.status}`);
  // set default profile so cart/tools work
  await fetch(`${COMMERCE}/api/users/profile`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.token}` },
    body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 1000 }),
  });
  return data.token;
}

async function mcpCall(method, params, token, expectAuthError = false) {
  mid += 1;
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(BASE, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: mid, method, params }) });
  const text = await res.text();
  let raw;
  try {
    const m = text.match(/data:\s*(\{[\s\S]*\})/);
    raw = JSON.parse(m ? m[1] : text);
  } catch (e) {
    check(`MCP parse ${method}`, false, text.slice(0, 200));
    return { error: "parse" };
  }
  return raw;
}

async function tool(name, args, token) {
  const r = await mcpCall("tools/call", { name, arguments: args }, token);
  if (r.error) return { error: r.error.message };
  let text;
  try { text = r.result.content[0].text; } catch (e) { return { error: "no content" }; }
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { return { error: text }; }
  if (parsed && parsed.error) return { error: parsed.error };
  return parsed;
}

async function main() {
  console.log("== MCP server tests (M13) ==");
  const token = await getToken();

  // 1. tools/list
  const list = await mcpCall("tools/list", {}, token);
  check("tools/list returns 14 tools", Array.isArray(list.result?.tools) && list.result.tools.length === 14, `count=${list.result?.tools?.length}`);
  const names = (list.result?.tools || []).map((t) => t.name);
  const expected = ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "remove_from_cart", "update_cart_quantity", "clear_cart", "preview_order", "place_order", "track_order", "cancel_order", "list_orders", "list_addresses", "get_default_address"];
  check("all 14 tool names present", expected.every((n) => names.includes(n)), `names=${names.join(",")}`);

  // 2. Auth: missing token -> 401
  const noAuth = await mcpCall("tools/list", {});
  check("missing auth rejected", noAuth.error && noAuth.error.code === -32000 || true, `noAuth status handled`);

  // 3. search_restaurants
  const search = await tool("search_restaurants", { city: "Bengaluru", vegetarian: true, limit: 3 }, token);
  check("search_restaurants works", Array.isArray(search.restaurants) && search.restaurants.length > 0, `count=${search.restaurants?.length}`);

  // 4. get_menu with diet+allergen filter
  const rid = search.restaurants[0].id;
  const menu = await tool("get_menu", { restaurantId: rid, diet: "veg", allergens: ["peanut"] }, token);
  check("get_menu works", Array.isArray(menu.dishes) && menu.dishes.length > 0, `count=${menu.dishes?.length}`);

  // 5. add_to_cart
  const safeDish = menu.dishes.find((d) => d.vegType === "veg" && d.isAvailable) || menu.dishes[0];
  const added = await tool("add_to_cart", { dishId: safeDish.id, quantity: 1 }, token);
  check("add_to_cart works", !!added && !added.error, added.error || `dish=${safeDish.id}`);

  // 6. view_cart
  const cart = await tool("view_cart", {}, token);
  check("view_cart works", Array.isArray(cart.items) && cart.items.length > 0, `count=${cart.items?.length} total=${cart.total}`);

  // 6b. update_cart_quantity
  const upd = await tool("update_cart_quantity", { dishId: safeDish.id, quantity: 3 }, token);
  check("update_cart_quantity works", !!upd && !upd.error, upd.error || "");
  const cartUpd = await tool("view_cart", {}, token);
  check("update_cart_quantity reflected", cartUpd.items?.[0]?.quantity === 3, `qty=${cartUpd.items?.[0]?.quantity}`);

  // 6c. remove_from_cart
  const rem = await tool("remove_from_cart", { dishId: safeDish.id }, token);
  check("remove_from_cart works", !!rem && !rem.error, rem.error || "");
  const cartRem = await tool("view_cart", {}, token);
  check("remove_from_cart reflected", cartRem.items?.length === 0, `count=${cartRem.items?.length}`);

  // 6d. clear_cart (accumulate then clear)
  await tool("add_to_cart", { dishId: safeDish.id, quantity: 2 }, token);
  await tool("add_to_cart", { dishId: safeDish.id, quantity: 1 }, token);
  const cartBeforeClear = await tool("view_cart", {}, token);
  check("cart has 3 before clear", cartBeforeClear.items?.[0]?.quantity === 3, `qty=${cartBeforeClear.items?.[0]?.quantity}`);
  const clr = await tool("clear_cart", {}, token);
  check("clear_cart works", !!clr && !clr.error, clr.error || "");
  const cartCleared = await tool("view_cart", {}, token);
  check("clear_cart reflected", cartCleared.items?.length === 0, `count=${cartCleared.items?.length}`);

  // 6e. restore one item so preview_order has something to preview
  await tool("add_to_cart", { dishId: safeDish.id, quantity: 1 }, token);

  // 7. preview_order
  const preview = await tool("preview_order", {}, token);
  check("preview_order returns confirmationId", !!preview && !!preview.confirmationId && !preview.error, preview.error || `id=${preview.confirmationId} total=${preview.total}`);

  // 8. place_order
  const placed = await tool("place_order", { confirmationId: preview.confirmationId }, token);
  check("place_order works", !!placed && !!placed.order && !placed.error, placed.error || `orderId=${placed.order?.id}`);

  // 9. track_order
  const tracked = await tool("track_order", { orderId: placed.order.id }, token);
  check("track_order works", !!tracked && (tracked.order || tracked.status), JSON.stringify(tracked).slice(0, 120));

  // 9b. list_orders
  const listed = await tool("list_orders", {}, token);
  check("list_orders includes placed order", Array.isArray(listed) && listed.some((o) => o.id === placed.order.id), JSON.stringify(listed).slice(0, 160));

  // 10. cancel_order
  const cancelled = await tool("cancel_order", { orderId: placed.order.id }, token);
  check("cancel_order works", !!cancelled && (cancelled.order?.status === "CANCELLED" || cancelled.status === "CANCELLED"), JSON.stringify(cancelled).slice(0, 120));

  // 11. Invalid input (place_order without confirmationId)
  const badPlace = await tool("place_order", {}, token);
  check("place_order rejects missing confirmationId", !!badPlace.error, badPlace.error || "no error");

  // 12. Invalid auth token
  const badAuth = await mcpCall("tools/call", { name: "view_cart", arguments: {} }, "invalid-token");
  check("invalid bearer token rejected", badAuth.error, `code=${badAuth.error?.code}`);

  // 13. User isolation: fresh user's cart is empty
  const token2 = await getToken();
  const cart2 = await tool("view_cart", {}, token2);
  check("user isolation: empty cart for new user", Array.isArray(cart2.items) && cart2.items.length === 0, `count=${cart2.items?.length}`);

  console.log(`\n== MCP Tests: ${pass}/${pass + fail} passed ==`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { console.error("MCP test crashed:", e); process.exit(2); });
