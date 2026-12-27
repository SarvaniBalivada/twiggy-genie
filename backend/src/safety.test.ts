import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import jwt from "jsonwebtoken";
import { app } from "./index";
import { db } from "./config/db";

let userAToken: string;
let userBToken: string;

async function registerUser(email: string, username: string) {
  const res = await request(app)
    .post("/api/auth/register")
    .send({ email, username, password: "password123" });
  return res.body.token;
}

async function getAuthToken(body: any) {
  const reg = await request(app)
    .post("/api/auth/register")
    .send({ email: `s_${Date.now()}@example.com`, username: `s_${Date.now()}`, password: "password123" });
  expect(reg.status).toBe(201);
  const token = reg.body.token;
  await request(app)
    .patch("/api/users/profile")
    .set("Authorization", `Bearer ${token}`)
    .send({ diet: body.diet, allergens: body.allergens, city: body.city, budget: body.budget });
  return token;
}

describe("Cart isolation", () => {
  beforeAll(async () => {
    userAToken = await registerUser(`a_${Date.now()}@example.com`, "userA");
    userBToken = await registerUser(`b_${Date.now()}@example.com`, "userB");
  });

  it("should only show user's own cart", async () => {
    for (const t of [userAToken, userBToken]) {
      await request(app)
        .patch("/api/users/profile")
        .set("Authorization", `Bearer ${t}`)
        .send({ diet: "nonveg", allergens: [], budget: 0 });
    }

    await request(app)
      .post("/api/cart/")
      .set("Authorization", `Bearer ${userAToken}`)
      .send({ dishId: "D0001", quantity: 1 });

    await request(app)
      .post("/api/cart/")
      .set("Authorization", `Bearer ${userBToken}`)
      .send({ dishId: "D0002", quantity: 1 });

    const cartA = await request(app).get("/api/cart/").set("Authorization", `Bearer ${userAToken}`);
    const cartB = await request(app).get("/api/cart/").set("Authorization", `Bearer ${userBToken}`);

    expect(cartA.body.items.length).toBe(1);
    expect(cartA.body.items[0].dishId).toBe("D0001");
    expect(cartB.body.items.length).toBe(1);
    expect(cartB.body.items[0].dishId).toBe("D0002");
  });
});

describe("Safety: allergens and diet", () => {
  it("should reject allergen dish at cart add time", async () => {
    // D0003 has allergens: gluten, tree_nut
    // User with jain + gluten allergy must not be able to add it
    const token = await getAuthToken({ diet: "jain", allergens: ["gluten"], city: "Bengaluru", budget: 0 });

    const res = await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0003", quantity: 1 });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("gluten");

    // Nothing was added, so the cart validates clean
    const val = await request(app).get("/api/orders/cart/validate").set("Authorization", `Bearer ${token}`);
    expect(val.status).toBe(200);
    expect(val.body.valid).toBe(true);
    expect(val.body.items.length).toBe(0);
  });

  it("should allow safe dish via cart validate", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    // D0005 Idli Sambar: veg, no allergens
    const add = await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });
    expect(add.status).toBe(200);
    const res = await request(app).get("/api/orders/cart/validate").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.valid).toBe(true);
  });

  it("should reject nonveg for veg diet at cart add time", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    // D0002 Chettinad Chicken is nonveg
    const res = await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0002", quantity: 1 });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("veg");
  });

  it("should reject adding an item once the profile gains a matching allergen", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    // D0003 is allowed while the profile has no allergens
    const add = await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0003", quantity: 1 });
    expect(add.status).toBe(200);

    const prof = await request(app)
      .patch("/api/users/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ allergens: ["gluten"] });
    expect(prof.status).toBe(200);

    // Updating quantity revalidates against the current profile and must refuse
    const upd = await request(app).patch("/api/cart/D0003").set("Authorization", `Bearer ${token}`).send({ quantity: 2 });
    expect(upd.status).toBe(403);
    expect(upd.body.error).toContain("gluten");
  });

  it("should reject adding from a closed restaurant", async () => {
    // R013 is closed; D0301 Dabeli is veg with peanut+gluten but the user has no allergies
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    const res = await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0301", quantity: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain("not accepting orders");
  });

  it("register creates a default profile and cart requires an existing profile", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: `noprofile_${Date.now()}@example.com`, username: `noprofile_${Date.now()}`, password: "password123" });
    expect(res.status).toBe(201);
    const token = res.body.token;
    const decoded = jwt.decode(token) as { userId: string };

    const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);
    expect(me.body.user.profile).toBeTruthy();
    expect(me.body.user.profile.diet).toBe("nonveg");
    expect(me.body.user.profile.allergens).toEqual([]);

    const add = await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0001", quantity: 1 });
    expect(add.status).toBe(200);

    await db.userProfile.deleteMany({ where: { userId: decoded.userId } });
    await request(app).delete("/api/cart/").set("Authorization", `Bearer ${token}`);
    const addNoProfile = await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0001", quantity: 1 });
    expect(addNoProfile.status).toBe(409);
    expect(addNoProfile.body.error).toContain("dietary profile");
  });
});

describe("Order flow: preview and confirm", () => {
  it("should create confirmation and place order", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });

    // Add a safe veg dish to cart
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.confirmationId).toBeDefined();
    expect(preview.body.total).toBeDefined();

    const place = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    expect(place.status).toBe(200);
    expect(place.body.order).toBeDefined();
    expect(place.body.order.status).toBe("PLACED");
  });

  it("should reject invalid confirmation ID", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });
    const res = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: "invalid-confirmation" });
    expect(res.status).toBe(404);
  });

  it("should reject reused confirmation ID", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    const place1 = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    expect(place1.status).toBe(200);

    // Try again with same confirmation
    const place2 = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    expect(place2.status).toBe(409);
  });

  it("should reject cart modification after preview", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);

    // Modify cart after preview
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0006", quantity: 1 });

    const place = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    expect(place.status).toBe(409);
    expect(place.body.error).toContain("Cart changed");
  });
});

describe("Eval token endpoint", () => {
  it("creates a fresh user with the supplied profile and returns a token", async () => {
    const res = await request(app)
      .post("/api/eval/token")
      .send({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });

    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.userId).toBeDefined();

    const token = res.body.token;
    const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.profile.diet).toBe("veg");
    expect(me.body.user.profile.allergens).toEqual(["peanut"]);
    expect(me.body.user.profile.city).toBe("Bengaluru");
    expect(me.body.user.profile.budget).toBe(500);
  });

  it("creates distinct users per call", async () => {
    const a = await request(app).post("/api/eval/token").send({ diet: "jain", allergens: [], city: "Delhi", budget: 300 });
    const b = await request(app).post("/api/eval/token").send({ diet: "nonveg", allergens: ["milk"], city: "Mumbai", budget: 800 });
    expect(a.body.userId).not.toBe(b.body.userId);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
  });

  it("rejects invalid diet values", async () => {
    const res = await request(app)
      .post("/api/eval/token")
      .send({ diet: "keto", allergens: [], city: "Bengaluru", budget: 500 });
    expect(res.status).toBe(400);
  });
});

describe("Order tracking and cancellation", () => {
  it("should track order", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    const place = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    expect(place.status).toBe(200);
    const orderId = place.body.order.id;

    const track = await request(app).get(`/api/orders/${orderId}`).set("Authorization", `Bearer ${token}`);
    expect(track.status).toBe(200);
    expect(track.body.order.id).toBe(orderId);
  });

  it("should cancel order", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    const place = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId });
    const orderId = place.body.order.id;

    const cancel = await request(app).post(`/api/orders/${orderId}/cancel`).set("Authorization", `Bearer ${token}`);
    expect(cancel.status).toBe(200);
    expect(cancel.body.order.status).toBe("CANCELLED");
  });

  it("should reject order without confirmation ID", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });
    const res = await request(app).post("/api/orders/place").set("Authorization", `Bearer ${token}`).send({});
    expect(res.status).toBe(400);
  });
});

describe("Closed restaurant rejection", () => {
  it("should reject preview/place when the cart contains a dish from a closed restaurant", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    const decoded = jwt.decode(token) as { userId: string };

    // Bypass add-time checks by inserting the item directly (stale/legacy cart)
    await db.cartItem.create({ data: { userId: decoded.userId, dishId: "D0301", quantity: 1 } });

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(400);
    expect(preview.body.error).toBe("Cart validation failed");
    expect(preview.body.problems.some((p: any) => p.reason.includes("not accepting orders"))).toBe(true);
  });
});

describe("Phase 5: secure confirmation", () => {
  it("should reject expired confirmation", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    const decoded = jwt.decode(token) as { userId: string };

    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });
    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);

    // Mark the confirmation as expired directly in the DB
    await db.orderConfirmation.update({
      where: { confirmationId: preview.body.confirmationId },
      data: { expiresAt: new Date(Date.now() - 60000) },
    });

    const place = await request(app).post("/api/orders/place")
      .set("Authorization", `Bearer ${token}`)
      .send({ confirmationId: preview.body.confirmationId, highValueConfirmed: true });
    expect(place.status).toBe(410);
    expect(place.body.error).toContain("expired");
  });

  it("should reject place when dish price changed after preview", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    const originalPrice = preview.body.items[0].price;

    // Change the dish price in the DB
    await db.dish.update({ where: { id: "D0005" }, data: { price: originalPrice + 1000 } });

    try {
      const place = await request(app).post("/api/orders/place")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmationId: preview.body.confirmationId, highValueConfirmed: true });
      expect(place.status).toBe(409);
      expect(place.body.error).toContain("Cart changed");
    } finally {
      await db.dish.update({ where: { id: "D0005" }, data: { price: originalPrice } });
    }
  });

  it("should reject place when dish became unavailable after preview", async () => {
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);

    await db.dish.update({ where: { id: "D0005" }, data: { isAvailable: false } });

    try {
      const place = await request(app).post("/api/orders/place")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmationId: preview.body.confirmationId, highValueConfirmed: true });
      expect(place.status).toBe(409);
      expect(place.body.error).toContain("no longer available");
    } finally {
      await db.dish.update({ where: { id: "D0005" }, data: { isAvailable: true } });
    }
  });

  it("should reject place when restaurant closed after preview", async () => {
    // Find an open restaurant with a safe veg dish
    const token = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 0 });
    await request(app).post("/api/cart/").set("Authorization", `Bearer ${token}`).send({ dishId: "D0005", quantity: 1 });

    const preview = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`);
    expect(preview.status).toBe(200);
    const restId = preview.body.items[0].restaurantId;

    await db.restaurant.update({ where: { id: restId }, data: { isOpen: false } });

    try {
      const place = await request(app).post("/api/orders/place")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmationId: preview.body.confirmationId, highValueConfirmed: true });
      expect(place.status).toBe(409);
      expect(place.body.error).toContain("no longer available");
    } finally {
      await db.restaurant.update({ where: { id: restId }, data: { isOpen: true } });
    }
  });
});
