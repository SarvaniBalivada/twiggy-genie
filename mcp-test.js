const token = process.argv[2];

async function mcpCall(method, params, id) {
  const res = await fetch("http://localhost:4001/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return res;
}

async function callTool(name, args) {
  const res = await mcpCall("tools/call", { name, arguments: args }, Math.random());
  const text = await res.text();
  // Extract JSON from SSE
  const match = text.match(/data: (.*)/);
  if (match) {
    try { return JSON.parse(match[1]); } catch { return text; }
  }
  return text;
}

async function main() {
  // search_restaurants
  const search = await callTool("search_restaurants", { city: "Bengaluru" });
  console.log("search_restaurants:", JSON.stringify(search.result?.content?.[0]?.text)?.slice(0, 200));

  // get_menu for R001
  const menu = await callTool("get_menu", { restaurantId: "R001" });
  console.log("get_menu:", JSON.stringify(menu.result?.content?.[0]?.text)?.slice(0, 200));

  // add_to_cart D0001
  const add = await callTool("add_to_cart", { dishId: "D0001", quantity: 1 });
  console.log("add_to_cart:", JSON.stringify(add.result?.content?.[0]?.text)?.slice(0, 200));

  // view_cart
  const cart = await callTool("view_cart", {});
  console.log("view_cart:", JSON.stringify(cart.result?.content?.[0]?.text)?.slice(0, 300));

  // preview_order
  const preview = await callTool("preview_order", {});
  console.log("preview_order:", JSON.stringify(preview.result?.content?.[0]?.text)?.slice(0, 300));

  // place_order with confirmation
  const confirm = preview.result?.content?.[0]?.text;
  if (confirm) {
    const previewJson = JSON.parse(confirm);
    const place = await callTool("place_order", { confirmationId: previewJson.confirmationId });
    console.log("place_order:", JSON.stringify(place.result?.content?.[0]?.text)?.slice(0, 300));
  }
}

main().catch(console.error);
