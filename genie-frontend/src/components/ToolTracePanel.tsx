import { ChatMessage } from "../types/chat";

const FRIENDLY_LABEL: Record<string, string> = {
  search_restaurants: "Searching restaurants",
  get_menu: "Opening menu",
  add_to_cart: "Adding to cart",
  view_cart: "Viewing cart",
  update_cart_item: "Updating cart",
  remove_from_cart: "Removing from cart",
  clear_cart: "Clearing cart",
  preview_order: "Preparing order preview",
  place_order: "Placing order",
  cancel_order: "Cancelling order",
  track_order: "Tracking order",
  get_default_address: "Getting your address",
  get_weather: "Checking weather",
  recommend: "Finding recommendations",
  check_allergens: "Checking allergens",
};

function friendlyArgs(name: string, args: any): string {
  if (!args || typeof args !== "object") return "";
  const keys = Object.keys(args);
  if (keys.length === 0) return "";
  const parts: string[] = [];
  for (const k of keys) {
    const v = args[k];
    if (v === undefined || v === null || v === "") continue;
    parts.push(`${k}: ${String(v)}`);
  }
  return parts.join(" · ");
}

function friendlyResult(name: string, result: any): string {
  if (!result) return "";
  if (name === "view_cart" || name === "get_cart") {
    const items = result?.items || result?.cart?.items || [];
    const total = result?.total ?? result?.cart?.total ?? 0;
    return `Cart has ${items.length ?? 0} item(s), total ₹${total}`;
  }
  if (name === "add_to_cart") {
    const dish = result?.dish?.name || result?.dishName || "item";
    const qty = result?.quantity ?? 1;
    return `Added ${qty}x ${dish}`;
  }
  if (name === "preview_order") {
    return `Preview ready · ₹${result?.total ?? 0}`;
  }
  if (name === "place_order") {
    return `Order placed · ID ${result?.orderId ?? result?.order?.id ?? ""}`;
  }
  if (name === "search_restaurants") {
    return `Found ${result?.restaurants?.length ?? result?.total ?? 0} place(s)`;
  }
  if (name === "get_default_address") {
    return result?.label || result?.address || "Address found";
  }
  if (name === "get_weather") {
    return `${result?.temp ?? ""}°C, ${result?.condition ?? ""}`;
  }
  if (name === "cancel_order") return "Order cancelled";
  if (name === "track_order") return `Status: ${result?.status ?? "tracking"}`;
  const ok = result?.ok !== false && !result?.error;
  return ok ? "Done" : (result?.error || "Completed");
}

export default function ToolTracePanel({ messages }: { messages: ChatMessage[] }) {
  const latest: Array<{ name: string; label: string; args: string; result: string; ok: boolean; time: string }> = [];

  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || !m.toolCalls) continue;
    for (let j = m.toolCalls.length - 1; j >= 0; j--) {
      const tc = m.toolCalls[j];
      const res = tc.result || {};
      const ok = res.ok !== false && !res.error && res.status !== 400 && res.status !== 403 && res.status !== 404 && res.status !== 500;
      latest.push({
        name: tc.name,
        label: FRIENDLY_LABEL[tc.name] || tc.name,
        args: friendlyArgs(tc.name, tc.args),
        result: friendlyResult(tc.name, res),
        ok,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      });
      break; // only the last tool call of the latest assistant turn
    }
    break; // only the latest assistant message
  }

  if (latest.length === 0) return null;

  return (
    <div className="flex-1 bg-gray-50 border-t border-gray-200 p-3 overflow-y-auto">
      <div className="flex items-center gap-2 mb-2 px-2">
        <span className="w-2 h-2 rounded-full bg-brand-500"></span>
        <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">What Genie did</span>
      </div>
      <div className="space-y-2">
        {latest.map((t, i) => (
          <div key={i} className="flex items-start gap-2 px-2 py-2 rounded-lg border border-gray-100 bg-white/60">
            <span className={`text-xs rounded-full px-2 py-0.5 ${t.ok ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"}`}>
              {t.ok ? "✓" : "✗"}
            </span>
            <div className="text-sm text-gray-800 leading-tight">
              <span className="font-medium text-brand-700">{t.label}</span>
              {t.args && <span className="text-gray-500 ml-1">({t.args})</span>}
              <br />
              <span className="text-xs text-gray-400">{t.result}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
