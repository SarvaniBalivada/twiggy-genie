import { loadEnv } from "../config/env";
import { db } from "../config/db";
import { getUserUsual } from "../orders/service";
import { TOOL_SCHEMAS, TOOL_MAP } from "./tools";
import { saveMessage } from "../chat/service";
import { buildSystemPrompt } from "./systemPrompt";

interface AgentOptions {
  userId: string;
  messages: any[];
  stream?: boolean;
  onToken?: (token: string) => void;
  language?: string;
}

interface ConversationContext {
  requestedDish?: string;
  city?: string;
  area?: string;
  deliveryAddress?: string;
  selectedAddressId?: string;
  diet?: string;
  dietaryPreference?: string;
  allergens?: string[];
  budget?: number;
  spicePreference?: string;
  maximumDeliveryMinutes?: number;
  stage?: "address" | "preferences" | "discovery" | "cart" | "preview" | "confirm" | "track";
  addressConfirmed?: boolean;
  addressChecked?: boolean;
  dietAsked?: boolean;
  missingInformation?: string[];
  lastOfferedDishes?: any[];
  usualDishes?: any[];
  pendingConfirmation?: string;
}

export async function runAgentLoop(opts: AgentOptions): Promise<{ reply: string; toolCalls: any[] }> {
  const lastUserMsg = opts.messages.filter((m: any) => m.role === "user").pop()?.content || "";
  if (lastUserMsg) await saveMessage(opts.userId, "user", lastUserMsg);
  // Force tool usage when the user is asking about food/restaurants/city so the LLM
  // cannot answer from its own knowledge — it must call search_restaurants (DB-backed).
  const foodKeywords = /(biryani|dish|restaurant|food|order|cart|menu|city|hyderabad|delhi|mumbai|bangalore|chennai|pune|kolkata|eat|hungry|craving)/i;
  const forceTools = foodKeywords.test(lastUserMsg);
  const env = loadEnv();
  const apiKey = env.GEMINI_API_KEY || env.LLM_API_KEY;
  if (!apiKey) {
    throw new Error("LLM not configured on the server");
  }
  const base = (env.LLM_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/+$/, "");
  const model = env.LLM_MODEL || "gemini-3.5-flash-lite";

  // Load conversation context from DB
  const profile = await db.userProfile.findUnique({
    where: { userId: opts.userId },
  });

  let ctx: ConversationContext = {};
  if (profile?.conversationContext && typeof profile.conversationContext === "object") {
    ctx = profile.conversationContext as ConversationContext;
  }

  // Merge profile fields into context
  if (profile?.diet) ctx.diet = profile.diet;
  if (profile?.allergens) ctx.allergens = profile.allergens as string[];
  if (profile?.city) ctx.city = profile.city;
  if (profile?.budget) ctx.budget = profile.budget;
  try { ctx.usualDishes = await getUserUsual(opts.userId); } catch {}

  // Build system prompt with current context
  const city = ctx.city || profile?.city;
  let weather = null;
  if (city) {
    try {
      const { getWeather } = await import("../services/weather.js");
      weather = await getWeather(city);
    } catch {}
  }
  const systemPrompt = buildSystemPrompt(ctx, profile, opts.language, weather);

  const messagesForLLM: any[] = [
    { role: "system", content: systemPrompt },
    ...opts.messages,
  ];

  // Step 1: Call Gemini with tools
  // Pre-resolve numbered references ("5,6", "first one", "2nd one", "option 3", etc.)
  // from lastOfferedDishes deterministically, independent of LLM reliability.
  const preResolvedToolCalls: any[] = [];
  if (ctx.lastOfferedDishes && ctx.lastOfferedDishes.length > 0) {
    const ordinalMap: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
    const numbers: number[] = [];
    // Ordinals: "the first one", "2nd one".
    for (const m of lastUserMsg.matchAll(/(?:the\s+)?(\d+)(?:st|nd|rd|th)\s*one\b/gi)) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= ctx.lastOfferedDishes.length && !numbers.includes(n)) numbers.push(n);
    }
    // Ordinal words: "first", "second", ...
    for (const word of Object.keys(ordinalMap)) {
      const re = new RegExp(`\\b${word}\\b`, "i");
      if (re.test(lastUserMsg)) {
        const n = ordinalMap[word];
        if (n >= 1 && n <= ctx.lastOfferedDishes.length && !numbers.includes(n)) numbers.push(n);
      }
    }
    // Standalone integers, including comma-separated like "5,6".
    for (const m of lastUserMsg.matchAll(/\b(\d{1,2})\b/g)) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= ctx.lastOfferedDishes.length && !numbers.includes(n)) numbers.push(n);
    }
    for (const n of numbers) {
      const dish = ctx.lastOfferedDishes[n - 1];
      if (dish && dish.id) {
        preResolvedToolCalls.push({
          id: "pre-" + Date.now() + "-" + n,
          function: {
            name: "add_to_cart",
            arguments: JSON.stringify({ dishId: dish.id, quantity: 1 }),
          },
        });
      }
    }
  }

  const geminiRes = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: messagesForLLM,
      tools: TOOL_SCHEMAS,
      tool_choice: forceTools ? "required" : "auto",
      stream: false,
    }),
  });

  if (!geminiRes.ok) {
    const body = await geminiRes.text().catch(() => "");
    throw new Error(`LLM provider error: ${body}`);
  }

  const geminiData = await geminiRes.json();
  const choice = geminiData.choices?.[0];
  const message = choice?.message || {};
  const toolCalls = message.tool_calls || [];

  const executedToolCalls: any[] = [];

  // Step 2: Execute tool calls if any
  // Merge LLM tool calls with pre-resolved numbered references.
  // Pre-resolution takes priority: if the user said "add the 2nd one", we add
  // that dish directly rather than trusting the LLM to re-search.
  let mergedToolCalls = [...toolCalls];
  if (preResolvedToolCalls.length > 0) {
    const llmCartDishIds = new Set();
    for (const tc of toolCalls) {
      if (tc.function.name === "add_to_cart") {
        try {
          const args = typeof tc.function.arguments === "string" ? JSON.parse(tc.function.arguments) : (tc.function.arguments || {});
          if (args.dishId) llmCartDishIds.add(args.dishId);
        } catch {}
      }
    }
    for (const pre of preResolvedToolCalls) {
      let preDishId: string | null = null;
      try {
        const pargs = typeof pre.function.arguments === "string" ? JSON.parse(pre.function.arguments) : (pre.function.arguments || {});
        preDishId = pargs.dishId || null;
      } catch {}
      if (preDishId && !llmCartDishIds.has(preDishId)) {
        mergedToolCalls.push(pre);
      }
    }
  }

  // "Cancel the order" with no ID: cancel the most recent active order deterministically,
  // so a plain "cancel the order" doesn't stall on asking for / picking an order ID.
  const cancelIntent = /\b(cancel(?:l)?(?:ed)? (it|the order|this order|my order)|undo (it|the order)|cancel order\b)/i;
  const mentionsOrderId = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
  const hasCancelOrderCall = toolCalls.some((tc: any) => tc.function.name === "cancel_order");
  if (cancelIntent.test(lastUserMsg) && !mentionsOrderId.test(lastUserMsg) && !hasCancelOrderCall) {
    const activeOrder = await db.order.findFirst({
      where: { userId: opts.userId, status: { in: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"] } },
      orderBy: { placedAt: "desc" },
    });
    if (activeOrder) {
      mergedToolCalls = [
        { id: "pre-cancel", function: { name: "cancel_order", arguments: JSON.stringify({ orderId: activeOrder.id }) } },
      ];
    }
  }

  if (mergedToolCalls.length > 0) {
    // Skip redundant get_default_address when address is already confirmed
    const toolCallsToExecute = mergedToolCalls.filter((tc: any) => {
      if (tc.function.name === "get_default_address" && ctx.addressChecked) {
        executedToolCalls.push({
          id: tc.id,
          name: tc.function.name,
          args: {},
          result: {
            address: ctx.selectedAddressId ? { id: ctx.selectedAddressId, address: ctx.deliveryAddress, city: ctx.city, label: "Saved", isDefault: true } : null,
            message: ctx.addressConfirmed ? "Using your saved delivery address" : "No saved delivery address. Please add an address in your Profile first.",
          },
        });
        return false;
      }
      return true;
    });

    for (const tc of toolCallsToExecute) {
      const toolDef = TOOL_MAP.get(tc.function.name);
      if (!toolDef) {
        executedToolCalls.push({
          id: tc.id,
          name: tc.function.name,
          error: `Unknown tool: ${tc.function.name}`,
        });
        continue;
      }

      let args: any = {};
      try {
        args = typeof tc.function.arguments === "string" ? JSON.parse(tc.function.arguments) : (tc.function.arguments || {});
      } catch {
        args = {};
      }

      try {
        const result = await toolDef.execute(opts.userId, args);
        executedToolCalls.push({
          id: tc.id,
          name: tc.function.name,
          args,
          result,
        });

        // Update conversation context based on tool results
        updateContextFromTool(ctx, toolDef.name, args, result);
      } catch (err: any) {
        executedToolCalls.push({
          id: tc.id,
          name: tc.function.name,
          args,
          error: err.message || "Tool execution failed",
        });
      }
    }

    // Verify cart persistence after any add_to_cart — never report success
    // unless the item is actually retrievable from the cart.
    const addToCartSuccesses = executedToolCalls.filter(
      (tc) => tc.name === "add_to_cart" && !tc.error && tc.result?.status !== 400 && tc.result?.status !== 403 && tc.result?.status !== 404
    );
    if (addToCartSuccesses.length > 0) {
      const viewCartTool = TOOL_MAP.get("view_cart");
      if (viewCartTool) {
        try {
          const cartResult = await viewCartTool.execute(opts.userId, {});
          executedToolCalls.push({
            id: "verify-" + Date.now(),
            name: "view_cart",
            args: {},
            result: cartResult,
          });
          updateContextFromTool(ctx, "view_cart", {}, cartResult);
        } catch (err: any) {
          executedToolCalls.push({
            id: "verify-" + Date.now(),
            name: "view_cart",
            args: {},
            error: err.message || "Cart verification failed",
          });
        }
      }
    }

    // Persist updated context
    await persistContext(opts.userId, ctx);

    // Step 3: Call Gemini again WITHOUT tools to format the final response
    // (Sending tools back triggers Google's thought_signature requirement)
    const toolResultsSummary = executedToolCalls
      .map((tc) => {
        if (tc.error) return `Tool ${tc.name} failed: ${tc.error}`;
        return friendlyToolSummary(tc.name, tc.args, tc.result);
      })
      .join("\n");

    const followupMessages: any[] = [
      { role: "system", content: systemPrompt },
      ...opts.messages,
      { role: "assistant", content: "I have the results ready." },
      { role: "user", content: `Here are the tool results:\n${toolResultsSummary}\n\nPlease summarize these results into a helpful response for the customer. Keep it concise and friendly. Mention specific dish names, prices, and restaurant names from the results. Do not include raw tool output or JSON in your response.` },
    ];

    const followupRes = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: followupMessages,
        stream: false,
      }),
    });

    if (!followupRes.ok) {
      const body = await followupRes.text().catch(() => "");
      throw new Error(`LLM provider error: ${body}`);
    }

    const followupData = await followupRes.json();
    let reply = followupData.choices?.[0]?.message?.content || "";

    if (!reply || reply.trim() === "") {
      reply = `Done. ${toolResultsSummary} How can I help you further?`;
    }

    await saveMessage(opts.userId, "assistant", reply, executedToolCalls);
    return { reply, toolCalls: executedToolCalls };
  }

  // No tool calls - Gemini returned text directly
  await saveMessage(opts.userId, "assistant", message.content || "", []);
  return { reply: message.content || "", toolCalls: [] };
}

function friendlyToolSummary(name: string, args: any, result: any): string {
  if (!result) return `${name}: no result`;
  const r: any = result;
  switch (name) {
    case "add_to_cart": {
      if (result?.error) return `Add to cart failed: ${result.error}`;
      const dish = result.cartItem?.dish?.name || r.dishName || "item";
      const qty = result.cartItem?.quantity ?? r.quantity ?? 1;
      return `Added ${qty}x ${dish} to cart`;
    }
    case "view_cart":
    case "get_cart": {
      const items = r.items || r.cart?.items || [];
      const total = r.total ?? r.cart?.total ?? 0;
      return `Cart has ${items.length ?? 0} item(s), total ₹${total}`;
    }
    case "preview_order": {
      return `Order preview ready · ₹${r.total ?? 0}`;
    }
    case "place_order": {
      return `Order placed · ${r.orderId ?? r.order?.id ?? "order"}`;
    }
    case "cancel_order": {
      return "Order cancelled";
    }
    case "search_restaurants": {
      return `Found ${r.restaurants?.length ?? r.total ?? 0} restaurant(s)`;
    }
    case "get_menu": {
      return `Menu loaded · ${r.dishes?.length ?? 0} dish(es)`;
    }
    case "get_default_address": {
      return `Address: ${r.address?.label || r.address?.address || "found"}`;
    }
    case "get_weather": {
      return `Weather: ${r.temp ?? ""}°C, ${r.condition ?? ""}`;
    }
    case "track_order": {
      return `Order status: ${r.status ?? "tracking"}`;
    }
    default: {
      const ok = r.ok !== false && !r.error && r.status !== 400 && r.status !== 403 && r.status !== 404 && r.status !== 500;
      return ok ? `${name}: done` : `${name}: ${r.error || "completed"}`;
    }
  }
}

function updateContextFromTool(ctx: ConversationContext, toolName: string, args: any, result: any): void {
  if (toolName === "search_restaurants" && result.dishes) {
    ctx.lastOfferedDishes = result.dishes.slice(0, 10).map((d: any) => ({
      id: d.id,
      name: d.name,
      restaurantName: d.restaurantName,
      price: d.price,
      vegType: d.vegType,
      spiceLevel: d.spiceLevel,
      allergens: d.allergens,
      prepMinutes: d.prepMinutes,
      rating: d.rating,
    }));
  }

  // Track requested dish from search
  if (toolName === "search_restaurants" && args.dish && !ctx.requestedDish) {
    ctx.requestedDish = args.dish;
  }

  // Track city
  if (args.city && !ctx.city) {
    ctx.city = args.city;
  }

  // Track diet
  if (args.diet && !ctx.diet) {
    ctx.diet = args.diet;
    ctx.dietaryPreference = args.diet;
  }

  // Track allergens
  if (args.allergens && args.allergens.length > 0 && (!ctx.allergens || ctx.allergens.length === 0)) {
    ctx.allergens = args.allergens;
  }

  // Track address selection
  if (toolName === "get_default_address") {
    ctx.addressChecked = true;
    if (result.address) {
      ctx.selectedAddressId = result.address.id;
      ctx.deliveryAddress = result.address.address;
      ctx.city = result.address.city || ctx.city;
      ctx.addressConfirmed = true;
    }
  }

  // Track preview order - store confirmation ID
  if (toolName === "preview_order" && result.confirmationId) {
    ctx.pendingConfirmation = result.confirmationId;
  }

  // Track place order success - clear pending confirmation
  if (toolName === "place_order" && result.order) {
    ctx.pendingConfirmation = undefined;
    ctx.lastOfferedDishes = [];
    ctx.requestedDish = undefined;
  }
}

async function persistContext(userId: string, ctx: ConversationContext): Promise<void> {
  try {
    await db.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        diet: ctx.diet || "nonveg",
        allergens: ctx.allergens || [],
        city: ctx.city || null,
        budget: ctx.budget || 0,
        conversationContext: ctx as any,
      },
      update: {
        diet: ctx.diet,
        allergens: ctx.allergens,
        city: ctx.city,
        budget: ctx.budget,
        conversationContext: ctx as any,
      },
    });
  } catch {
    // Best-effort persistence; don't fail the request if DB write fails
  }
}




