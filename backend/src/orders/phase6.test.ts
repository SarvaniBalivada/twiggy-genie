import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { app } from "../index";
import { db } from "../config/db";

let tokenA: string;
let tokenB: string;
let userAId: string;

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

async function register(email: string, username: string) {
  const res = await request(app).post("/api/auth/register").send({ email, username, password: "password123" });
  expect(res.status).toBe(201);
  return res.body.token as string;
}

async function placeOrder(token: string, dishId: string) {
  const add = await request(app).post("/api/cart/").set(auth(token)).send({ dishId, quantity: 1 });
  expect(add.status).toBe(200);
  const pv = await request(app).post("/api/orders/preview").set(auth(token)).send({});
  expect(pv.status).toBe(200);
  expect(pv.body.confirmationId).toBeTruthy();
  const pl = await request(app).post("/api/orders/place").set(auth(token)).send({ confirmationId: pv.body.confirmationId });
  expect(pl.status).toBe(200);
  return pl.body.order as { id: string; status: string; totalAmount: number };
}

describe("Phase 6 order tracking and cancellation", () => {
  beforeAll(async () => {
    const stamp = Date.now();
    tokenA = await register(`a6_${stamp}@example.com`, `userA6_${stamp}`);
    tokenB = await register(`b6_${stamp}@example.com`, `userB6_${stamp}`);
    const me = await request(app).get("/api/users/me").set(auth(tokenA));
    userAId = me.body.user.id;
  });

  it("tracks every status and enforces ownership", async () => {
    const order = await placeOrder(tokenA, "D0005");
    for (const status of ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]) {
      await db.order.update({ where: { id: order.id }, data: { status } });
      const own = await request(app).get(`/api/orders/${order.id}`).set(auth(tokenA));
      expect(own.status).toBe(200);
      expect(own.body.order.status).toBe(status);
      const other = await request(app).get(`/api/orders/${order.id}`).set(auth(tokenB));
      expect(other.status).toBe(404);
      expect(other.body.error).toBe("Order not found");
    }
  });

  it("cancels eligible orders and rejects delivered/cancelled/others", async () => {
    const o1 = await placeOrder(tokenA, "D0001");

    const canc = await request(app).post(`/api/orders/${o1.id}/cancel`).set(auth(tokenA));
    expect(canc.status).toBe(200);
    expect(canc.body.order.status).toBe("CANCELLED");

    const again = await request(app).post(`/api/orders/${o1.id}/cancel`).set(auth(tokenA));
    expect(again.status).toBe(400);
    expect(again.body.error).toContain("cannot be cancelled");

    await db.order.update({ where: { id: o1.id }, data: { status: "DELIVERED" } });
    const del = await request(app).post(`/api/orders/${o1.id}/cancel`).set(auth(tokenA));
    expect(del.status).toBe(400);
    expect(del.body.error).toContain("cannot be cancelled");

    const o2 = await placeOrder(tokenB, "D0005");
    const otherTrack = await request(app).get(`/api/orders/${o2.id}`).set(auth(tokenA));
    expect(otherTrack.status).toBe(404);
    const otherCancel = await request(app).post(`/api/orders/${o2.id}/cancel`).set(auth(tokenA));
    expect(otherCancel.status).toBe(404);
    const stillPlaced = await db.order.findUnique({ where: { id: o2.id } });
    expect(stillPlaced?.status).toBe("PLACED");
  });

  it("history returns only the caller's orders", async () => {
    const h = await request(app).get("/api/orders/history").set(auth(tokenA));
    expect(h.status).toBe(200);
    expect(Array.isArray(h.body.orders)).toBe(true);
    expect(h.body.orders.length).toBeGreaterThan(0);
    expect(h.body.orders.every((o: any) => o.userId === userAId)).toBe(true);
    const o2 = await placeOrder(tokenB, "D0001");
    const hA = await request(app).get("/api/orders/history").set(auth(tokenA));
    expect(hA.body.orders.some((o: any) => o.id === o2.id)).toBe(false);
  });
});