import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { app } from "./index";

const EMAIL = `test_${Date.now()}@example.com`;
const USERNAME = `testuser_${Date.now()}`;
let token: string;

describe("Twiggy Commerce API", () => {
  it("should register a user", async () => {
    const res = await request(app)
      .post("/api/auth/register")
      .send({ email: EMAIL, username: USERNAME, password: "password123" });
    expect(res.status).toBe(201);
    expect(res.body.token).toBeDefined();
    expect(res.body.user.email).toBe(EMAIL);
  });

  it("should login with same credentials", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: EMAIL, password: "password123" });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeDefined();
    token = res.body.token;

    // A registered user has no profile yet; set one so cart safety checks apply.
    const prof = await request(app)
      .patch("/api/users/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ diet: "nonveg", allergens: [], budget: 0 });
    expect(prof.status).toBe(200);
    expect(prof.body.profile.diet).toBe("nonveg");
  });

  it("should reject invalid login", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .send({ email: EMAIL, password: "wrong" });
    expect(res.status).toBe(401);
  });

  it("should list restaurants", async () => {
    const res = await request(app).get("/api/restaurants?city=Bengaluru");
    expect(res.status).toBe(200);
    expect(res.body.restaurants.length).toBeGreaterThan(0);
    expect(res.body.total).toBeGreaterThan(0);
  });

  it("should get menu for R001", async () => {
    const res = await request(app).get("/api/restaurants/R001/menu");
    expect(res.status).toBe(200);
    expect(res.body.restaurant.id).toBe("R001");
    expect(res.body.dishes.length).toBeGreaterThan(0);
  });

  it("should add D0001 to cart (authenticated)", async () => {
    const res = await request(app)
      .post("/api/cart/")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: "D0001", quantity: 1 });
    expect(res.status).toBe(200);
    expect(res.body.dishId).toBe("D0001");
  });

  it("should view cart (authenticated)", async () => {
    const res = await request(app)
      .get("/api/cart/")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.items.length).toBeGreaterThan(0);
  });

  it("should update cart quantity", async () => {
    const res = await request(app)
      .patch("/api/cart/D0001")
      .set("Authorization", `Bearer ${token}`)
      .send({ quantity: 2 });
    expect(res.status).toBe(200);
  });

  it("should get auth token via register and profile patch", async () => {
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email: `at_${Date.now()}@example.com`, username: `at_${Date.now()}`, password: "password123" });
    expect(reg.status).toBe(201);
    const token = reg.body.token;
    expect(token).toBeDefined();
    expect(typeof token).toBe("string");

    const prof = await request(app)
      .patch("/api/users/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
    expect(prof.status).toBe(200);
    expect(prof.body.profile.diet).toBe("veg");
    expect(prof.body.profile.allergens).toEqual(["peanut"]);
  });

  it("should reject invalid diet value on profile patch", async () => {
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ email: `id_${Date.now()}@example.com`, username: `id_${Date.now()}`, password: "password123" });
    expect(reg.status).toBe(201);
    const token = reg.body.token;
    const res = await request(app)
      .patch("/api/users/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ diet: "invalid" });
    expect(res.status).toBe(400);
  });

  it("should reject missing auth", async () => {
    const res = await request(app).get("/api/cart/");
    expect(res.status).toBe(401);
  });
});
