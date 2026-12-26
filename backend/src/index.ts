import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { z } from "zod";
import { loadEnv } from "./config/env";
import { db } from "./config/db";

import authRoutes from "./auth/routes";
import userRoutes from "./users/routes";
import restaurantRoutes from "./restaurants/routes";
import cartRoutes from "./cart/routes";
import orderRoutes, { startOrderStatusSimulator } from "./orders/routes";
import evalRoutes from "./eval/routes";
import agentRoutes from "./agent/routes";
import chatRoutes from "./chat/routes";
import groupCartRoutes from "./groupCart/routes";
import { listDishes, getDish, searchDishes } from "./services/dishes";

dotenv.config();
const env = loadEnv();

const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "twiggy-commerce-api" });
});

app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/restaurants", restaurantRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/eval", evalRoutes);
app.use("/api/agent", agentRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/group-cart", groupCartRoutes);

app.get("/api/weather", async (req, res) => {
  const city = (req.query.city as string) || "Bengaluru";
  const { getWeather } = await import("./services/weather.js");
  const weather = await getWeather(city);
  if (!weather) return res.status(502).json({ error: "Weather unavailable" });
  return res.json(weather);
});
app.get("/api/dishes/search", async (req, res) => {
  const q = z.string().min(1).safeParse(req.query.q);
  if (!q.success) {
    return res.status(400).json({ error: "Query parameter 'q' is required" });
  }
  const allergensRaw = req.query.allergens;
  const allergens: string[] = Array.isArray(allergensRaw)
    ? allergensRaw.map(String)
    : allergensRaw
    ? String(allergensRaw).split(",")
    : [];
  const result = await searchDishes(q.data, {
    page: parseInt(String(req.query.page ?? "1"), 10),
    limit: parseInt(String(req.query.limit ?? "20"), 10),
    city: req.query.city as string | undefined,
    diet: req.query.diet as string | undefined,
    allergens,
    maxPrice: req.query.maxPrice ? parseFloat(String(req.query.maxPrice)) : undefined,
  });
  return res.json(result);
});

app.get("/api/dishes", async (req, res) => {
  const allergensRaw = req.query.allergens;
  const allergens: string[] = Array.isArray(allergensRaw)
    ? allergensRaw.map(String)
    : allergensRaw
    ? String(allergensRaw).split(",")
    : [];
  const result = await listDishes({
    restaurantId: req.query.restaurantId as string | undefined,
    search: req.query.q as string | undefined,
    city: req.query.city as string | undefined,
    diet: req.query.diet as string | undefined,
    allergens,
    vegType: req.query.vegType as string | undefined,
    jainFriendly: req.query.jainFriendly === "true" ? true : req.query.jainFriendly === "false" ? false : undefined,
    minPrice: req.query.minPrice ? parseFloat(String(req.query.minPrice)) : undefined,
    maxPrice: req.query.maxPrice ? parseFloat(String(req.query.maxPrice)) : undefined,
    spiceLevel: req.query.spiceLevel ? parseInt(String(req.query.spiceLevel), 10) : undefined,
    page: parseInt(String(req.query.page ?? "1"), 10),
    limit: parseInt(String(req.query.limit ?? "20"), 10),
  });
  return res.json(result);
});

app.get("/api/dishes/:id", async (req, res) => {
  const dish = await getDish(req.params.id);
  if (!dish) {
    return res.status(404).json({ error: "Dish not found" });
  }
  return res.json({ dish });
});

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use((err: any, _req: any, res: any, _next: any) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

const PORT = env.PORT;

async function main() {
  await db.$connect();
  console.log("Database connected");

  if (env.NODE_ENV !== "test") {
    startOrderStatusSimulator();
    console.log("Order status simulator started");
    app.listen(PORT, () => {
      console.log(`Twiggy Commerce API listening on http://localhost:${PORT}`);
    });
  }
}

main().catch((err) => {
  console.error("Failed to start", err);
  process.exit(1);
});

export { app };




