import { Router } from "express";
import { z } from "zod";
import { listRestaurants, searchRestaurants, getRestaurant, getMenu } from "../services/restaurants";
import { listDishes, getDish, searchDishes } from "../services/dishes";

const router = Router();

const querySchema = z.object({
  city: z.string().optional(),
  cuisine: z.string().optional(),
  minRating: z.string().transform((v) => (v ? parseFloat(v) : undefined)).optional(),
  maxPriceBand: z.string().transform((v) => (v ? parseInt(v, 10) : undefined)).optional(),
  vegetarian: z.string().transform((v) => v === "true").optional(),
  page: z.string().default("1"),
  limit: z.string().default("20"),
});

router.get("/", async (req, res) => {
  const parsed = querySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid query", details: parsed.error.flatten() });
  }
  const data = parsed.data;
  const result = await listRestaurants({
    city: data.city,
    cuisine: data.cuisine,
    minRating: data.minRating,
    maxPriceBand: data.maxPriceBand,
    vegetarian: data.vegetarian,
    page: parseInt(data.page, 10),
    limit: parseInt(data.limit, 10),
  });
  return res.json(result);
});

router.get("/search", async (req, res) => {
  const q = z.string().min(1).safeParse(req.query.q);
  if (!q.success) {
    return res.status(400).json({ error: "Query parameter 'q' is required" });
  }
  const result = await searchRestaurants(q.data, {
    city: req.query.city as string | undefined,
    cuisine: req.query.cuisine as string | undefined,
    page: parseInt(String(req.query.page ?? "1"), 10),
    limit: parseInt(String(req.query.limit ?? "20"), 10),
  });
  return res.json(result);
});

router.get("/:id", async (req, res) => {
  const restaurant = await getRestaurant(req.params.id);
  if (!restaurant) {
    return res.status(404).json({ error: "Restaurant not found" });
  }
  return res.json({ restaurant });
});

router.get("/:id/menu", async (req, res) => {
  const diet = req.query.diet as string | undefined;
  const allergensRaw = req.query.allergens;
  const allergens: string[] = Array.isArray(allergensRaw)
    ? allergensRaw.map(String)
    : allergensRaw
    ? String(allergensRaw).split(",")
    : [];
  const menu = await getMenu(req.params.id, { diet, allergens });
  if (!menu) {
    return res.status(404).json({ error: "Restaurant not found" });
  }
  return res.json(menu);
});

const dishQuerySchema = z.object({
  q: z.string().optional(),
  restaurantId: z.string().optional(),
  vegType: z.string().optional(),
  jainFriendly: z.string().transform((v) => v === "true").optional(),
  minPrice: z.string().transform((v) => (v ? parseFloat(v) : undefined)).optional(),
  maxPrice: z.string().transform((v) => (v ? parseFloat(v) : undefined)).optional(),
  spiceLevel: z.string().transform((v) => (v ? parseInt(v, 10) : undefined)).optional(),
  allergens: z.string().optional(),
  page: z.string().default("1"),
  limit: z.string().default("20"),
});

router.get("/dishes", async (req, res) => {
  const parsed = dishQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid query", details: parsed.error.flatten() });
  }
  const data = parsed.data;
  const result = await listDishes({
    restaurantId: data.restaurantId,
    search: data.q,
    vegType: data.vegType,
    jainFriendly: data.jainFriendly,
    minPrice: data.minPrice,
    maxPrice: data.maxPrice,
    spiceLevel: data.spiceLevel,
    allergens: data.allergens ? data.allergens.split(",") : [],
    page: parseInt(data.page, 10),
    limit: parseInt(data.limit, 10),
  });
  return res.json(result);
});

router.get("/dishes/:id", async (req, res) => {
  const dish = await getDish(req.params.id);
  if (!dish) {
    return res.status(404).json({ error: "Dish not found" });
  }
  return res.json({ dish });
});

router.get("/dishes/search", async (req, res) => {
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

export default router;
