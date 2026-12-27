import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { db } from "../test/setup";
import { runAgentLoop } from "./agentLoop";
import { previewOrder, placeOrder } from "../orders/service";

const EMAIL = `cancel_${Date.now()}@example.com`;
const USERNAME = `canceluser_${Date.now()}`;

let userId: string;
let dishA: any;
let dishB: any;

function mockLLM(handler: (body: any) => any) {
  const fn = vi.fn(async (_url: string, init: any) => ({
    ok: true,
    status: 200,
    json: async () => handler(JSON.parse(init.body)),
    text: async () => JSON.stringify(handler(JSON.parse(init.body))),
  }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeAll(async () => {
  process.env.LLM_API_KEY ??= "test-key";
  process.env.GEMINI_API_KEY ??= "test-key";
  const user = await db.user.create({
    data: { email: EMAIL, username: USERNAME, password: "x", role: "customer" },
  });
  userId = user.id;

  const dish = await db.dish.findFirst({
    where: { isAvailable: true, restaurant: { isOpen: true } },
    include: { restaurant: true },
  });
  if (!dish) throw new Error("No available dish found");
  dishA = dish;
  const second = await db.dish.findFirst({
    where: { id: { not: dish.id }, isAvailable: true, restaurant: { isOpen: true } },
    include: { restaurant: true },
  });
  if (!second) throw new Error("No second available dish found");
  dishB = second;

  await db.userProfile.create({
    data: {
      userId,
      diet: "nonveg",
      allergens: [],
      budget: 0,
      city: "Bengaluru",
      conversationContext: {},
    },
  });
  await db.deliveryAddress.create({
    data: {
      userId,
      label: "Home",
      address: "1 Test Street, Bengaluru",
      city: "Bengaluru",
      latitude: dish.restaurant.latitude,
      longitude: dish.restaurant.longitude,
      isDefault: true,
    },
  });
  await db.cartItem.create({ data: { userId, dishId: dish.id, quantity: 1 } });
});

afterAll(async () => {
  if (userId) await db.user.delete({ where: { id: userId } });
});

afterEach(() => vi.unstubAllGlobals());

describe("Cancel latest active order via chat (no ID)", () => {
  it("cancels the latest active order without needing an order ID", async () => {
    await db.cartItem.deleteMany({ where: { userId } });
    await db.cartItem.create({ data: { userId, dishId: dishA.id, quantity: 1 } });
    const preview = await previewOrder(userId);
    expect((preview as any).error).toBeFalsy();
    const placed = (await placeOrder(userId, (preview as any).confirmationId, {})) as any;
    expect(placed.order).toBeTruthy();

    mockLLM((body) => {
      if (body.tools) {
        return { choices: [{ message: { content: null } }] };
      }
      return { choices: [{ message: { content: "Cancelled." } }] };
    });

    const res = await runAgentLoop({
      userId,
      messages: [{ role: "user", content: "Cancel the order" }],
    });

    expect(res.toolCalls.map((tc) => tc.name)).toEqual(["cancel_order"]);
    const order = (await db.order.findFirst({ where: { userId }, orderBy: { placedAt: "desc" } }))!;
    expect(order.status).toBe("CANCELLED");
  });

  it("adds multiple numbered dishes from '5,6'-style references", async () => {
    await db.cartItem.deleteMany({ where: { userId } });
    const offered = [
      { id: dishA.id, name: dishA.name, restaurantName: dishA.restaurant.name, price: dishA.price },
      { id: dishB.id, name: dishB.name, restaurantName: dishB.restaurant.name, price: dishB.price },
    ];
    await db.userProfile.update({
      where: { userId },
      data: { conversationContext: { lastOfferedDishes: offered, stage: "discovery" } },
    });

    mockLLM((body) => {
      if (body.tools) {
        return { choices: [{ message: { content: null } }] };
      }
      return { choices: [{ message: { content: "Added to cart." } }] };
    });

    const res = await runAgentLoop({
      userId,
      messages: [{ role: "user", content: "1,2" }],
    });

    const addCalls = res.toolCalls.filter((tc) => tc.name === "add_to_cart");
    expect(addCalls.length).toBe(2);
    const cart = await db.cartItem.findMany({ where: { userId } });
    expect(cart.length).toBe(2);
  });
});
