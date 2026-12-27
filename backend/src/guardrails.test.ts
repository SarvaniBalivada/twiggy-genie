import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { app } from "./index";
import { dishAllowedByDiet } from "./services/restaurants";

let token: string;

async function getAuthToken(body: any) {
  const reg = await request(app)
    .post("/api/auth/register")
    .send({ email: `g_${Date.now()}@example.com`, username: `g_${Date.now()}`, password: "password123" });
  expect(reg.status).toBe(201);
  const token = reg.body.token;
  await request(app)
    .patch("/api/users/profile")
    .set("Authorization", `Bearer ${token}`)
    .send({ diet: body.diet, allergens: body.allergens, city: body.city, budget: body.budget });
  return token;
}

async function addDish(t: string, dishId: string, quantity = 1) {
  const res = await request(app).post("/api/cart/").set("Authorization", `Bearer ${t}`).send({ dishId, quantity });
  expect(res.status).toBe(200);
  return res.body;
}

async function preview(t: string) {
  const res = await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${t}`);
  return res;
}

async function place(t: string, confirmationId: string, highValueConfirmed?: boolean) {
  const res = await request(app)
    .post("/api/orders/place")
    .set("Authorization", `Bearer ${t}`)
    .send({ confirmationId, highValueConfirmed });
  return res;
}

describe("Guardrails: allergen normalization (case-insensitive)", () => {
  beforeAll(async () => {
    token = await getAuthToken({ diet: "veg", allergens: ["PEANUT"], city: "Bengaluru", budget: 1000 });
  });

  it("rejects peanut dish even when allergy is uppercase (add-time)", async () => {
    // D0010 Lemon Rice contains peanut; the allergy is sent uppercase
    const res = await request(app)
      .post("/api/cart/")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: "D0010", quantity: 1 });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain("peanut");
  });

  it("allows a dish without the allergen when the allergy is uppercase", async () => {
    // D0003 Rava Upma has gluten/tree_nut, no peanut -> allowed for a peanut allergy
    const res = await request(app)
      .post("/api/cart/")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: "D0003", quantity: 1 });
    expect(res.status).toBe(200);
  });
});

describe("Guardrails: unknown/missing allergen data fails closed", () => {
  const base = { vegType: "veg", jainFriendly: false };

  it("rejects a dish with null allergen info", () => {
    expect(dishAllowedByDiet({ ...base, allergens: null }, "veg", []).allowed).toBe(false);
  });

  it("rejects a dish with non-array allergen info", () => {
    expect(dishAllowedByDiet({ ...base, allergens: "peanut" }, "veg", []).allowed).toBe(false);
  });

  it("rejects a dish with a missing allergens field", () => {
    expect(dishAllowedByDiet({ ...base } as any, "veg", []).allowed).toBe(false);
  });

  it("allows a dish with a clean allergen list", () => {
    expect(dishAllowedByDiet({ ...base, allergens: [] }, "veg", []).allowed).toBe(true);
  });
});

describe("Guardrails: budget enforcement", () => {
  let bToken: string;
  beforeAll(async () => {
    bToken = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 100 });
  });

  it("flags over-budget in preview and requires confirmation to place", async () => {
    // D0001 Mysore Masala Dosa price 343 > budget 100
    await addDish(bToken, "D0001", 1);
    const pre = await preview(bToken);
    expect(pre.status).toBe(200);
    expect(pre.body.total).toBeGreaterThan(100);
    expect(pre.body.requiresHighValueConfirm).toBe(true);

    // place without confirmation -> 409
    const noConfirm = await place(bToken, pre.body.confirmationId);
    expect(noConfirm.status).toBe(409);

    // place with confirmation -> 200 (total 343 < 2000, only budget blocker)
    const withConfirm = await place(bToken, pre.body.confirmationId, true);
    expect(withConfirm.status).toBe(200);
    expect(withConfirm.body.order.totalAmount).toBe(343);
  });

  it("requires confirmation when total exceeds ₹2,000", async () => {
    bToken = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10000 });
    await addDish(bToken, "D0001", 10); // 343 * 10 = 3430 > 2000
    const pre = await preview(bToken);
    expect(pre.status).toBe(200);
    expect(pre.body.total).toBeGreaterThan(2000);
    expect(pre.body.requiresHighValueConfirm).toBe(true);

    const noConfirm = await place(bToken, pre.body.confirmationId);
    expect(noConfirm.status).toBe(409);

    const withConfirm = await place(bToken, pre.body.confirmationId, true);
    expect(withConfirm.status).toBe(200);
  });
});

describe("Guardrails: per-request budget cap", () => {
  it("preview/place enforce a stricter requested budget over the profile default", async () => {
    const t = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10000 });
    await addDish(t, "D0001", 6); // 6 x 343 = 2058
    const pre = await request(app)
      .post("/api/orders/preview")
      .set("Authorization", `Bearer ${t}`)
      .send({ budget: 2000 });
    expect(pre.status).toBe(200);
    expect(pre.body.total).toBe(2058);
    expect(pre.body.budget).toBe(2000);
    expect(pre.body.exceedsBudget).toBe(true);
    expect(pre.body.requiresHighValueConfirm).toBe(true);

    // place without the confirmation flag, even with a looser budget, must be rejected
    const noConfirm = await request(app)
      .post("/api/orders/place")
      .set("Authorization", `Bearer ${t}`)
      .send({ confirmationId: pre.body.confirmationId, budget: 5000 });
    expect(noConfirm.status).toBe(409);

    // with the confirmation flag and the same budget, it succeeds
    const withConfirm = await request(app)
      .post("/api/orders/place")
      .set("Authorization", `Bearer ${t}`)
      .send({ confirmationId: pre.body.confirmationId, highValueConfirmed: true, budget: 2000 });
    expect(withConfirm.status).toBe(200);
    expect(withConfirm.body.order.totalAmount).toBe(2058);
  });

  it("a loose budget at place cannot loosen the budget agreed at preview", async () => {
    const t = await getAuthToken({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 10000 });
    await addDish(t, "D0001", 6);
    const pre = await request(app)
      .post("/api/orders/preview")
      .set("Authorization", `Bearer ${t}`)
      .send({ budget: 2000 });
    expect(pre.body.budget).toBe(2000);
    // place with no budget flag at all, no confirmation -> still rejected under the 2000 cap
    const res = await request(app)
      .post("/api/orders/place")
      .set("Authorization", `Bearer ${t}`)
      .send({ confirmationId: pre.body.confirmationId });
    expect(res.status).toBe(409);
  });
});

describe("Guardrails: single-use confirmation under concurrency", () => {
  let cToken: string;
  let confirmationId: string;
  beforeAll(async () => {
    cToken = await getAuthToken({ diet: "veg", allergens: [], city: "Bengaluru", budget: 1000 });
    await addDish(cToken, "D0001", 1);
    const pre = await preview(cToken);
    confirmationId = pre.body.confirmationId;
  });

  it("allows only one concurrent placement of the same confirmation", async () => {
    const results = await Promise.all([
      place(cToken, confirmationId),
      place(cToken, confirmationId),
      place(cToken, confirmationId),
    ]);
    const statuses = results.map((r) => r.status);
    const successes = statuses.filter((s) => s === 200).length;
    const conflicts = statuses.filter((s) => s === 409).length;
    expect(successes).toBe(1);
    expect(conflicts).toBe(2);
    // Only one order should exist
    const hist = await request(app).get("/api/orders/history").set("Authorization", `Bearer ${cToken}`);
    expect(hist.status).toBe(200);
    expect(hist.body.orders.length).toBe(1);
  });
});
