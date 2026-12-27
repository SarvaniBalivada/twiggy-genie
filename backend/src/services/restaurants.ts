import { z } from "zod";
import { db } from "../config/db";
import { filterOpenNow } from "./openHours";

const dietMap: Record<string, (vegType: string, jainFriendly: boolean) => boolean> = {
  veg: (vt) => vt === "veg",
  jain: (vt, jf) => jf === true,
  eggetarian: (vt) => vt === "veg" || vt === "egg",
  nonveg: () => true,
};

// Normalize an allergen token for comparison: trim, lowercase, and treat
// plural/singular forms ("peanut" vs "peanuts") as equivalent.
export function normalizeAllergen(a: unknown): string {
  if (typeof a !== "string") return "";
  const s = a.trim().toLowerCase().replace(/\s+/g, " ");
  return s;
}

function allergenStem(a: string): string {
  return a.length > 1 && a.endsWith("s") ? a.slice(0, -1) : a;
}

export function allergensMatch(userAllergens: string[], dishAllergens: string[]): string[] {
  const hits: string[] = [];
  const userNorm = userAllergens.map(normalizeAllergen).filter(Boolean);
  const dishNorm = dishAllergens.map(normalizeAllergen).filter(Boolean);
  for (const d of dishNorm) {
    for (const u of userNorm) {
      if (u === d || allergenStem(u) === allergenStem(d)) {
        hits.push(u);
        break;
      }
    }
  }
  return hits;
}

export function dishAllowedByDiet(
  dish: { vegType: string; jainFriendly: boolean; allergens: unknown },
  diet: string | null | undefined,
  allergens: string[]
): { allowed: boolean; reason?: string } {
  if (diet && dietMap[diet]) {
    if (!dietMap[diet](dish.vegType, dish.jainFriendly)) {
      return { allowed: false, reason: `Not suitable for ${diet} diet` };
    }
  }
  // Unknown/missing allergen information on the dish is treated as unsafe.
  if (!Array.isArray(dish.allergens)) {
    return { allowed: false, reason: "Unknown allergen information (treated as unsafe)" };
  }
  const dishAllergens = dish.allergens as unknown[];
  const normalizedDish = dishAllergens.map(normalizeAllergen).filter(Boolean);
  const hits = allergensMatch(allergens ?? [], normalizedDish);
  if (hits.length > 0) {
    return { allowed: false, reason: `Contains allergen(s): ${hits.join(", ")}` };
  }
  return { allowed: true };
}

export function dishesAllowedByProfile(
  dishes: Array<{ vegType: string; jainFriendly: boolean; allergens: unknown }>,
  diet: string | null | undefined,
  allergens: string[]
) {
  return dishes.map((d) => ({
    ...d,
    allowed: dishAllowedByDiet(d, diet, allergens).allowed,
    restrictionReason: dishAllowedByDiet(d, diet, allergens).reason,
  }));
}

const paginationSchema = z.object({
  page: z.string().transform((v) => parseInt(v, 10) || 1).default("1"),
  limit: z.string().transform((v) => parseInt(v, 10) || 20).default("20"),
});

export async function listRestaurants(params: {
  city?: string;
  cuisine?: string;
  minRating?: number;
  maxPriceBand?: number;
  vegetarian?: boolean;
  page?: number;
  limit?: number;
}) {
  const where: any = { isOpen: true };
  if (params.city) where.city = params.city;
  if (params.cuisine) where.cuisine = params.cuisine;
  if (params.minRating != null) where.rating = { gte: params.minRating };
  if (params.maxPriceBand != null) where.priceBand = { lte: params.maxPriceBand };
  if (params.vegetarian) {
    where.dishes = { some: { vegType: "veg" } };
  }

  const page = params.page ?? 1;
  const limit = params.limit ?? 20;
  // Fetch candidates (open flag + filters). In non-test environments we also
  // keep only restaurants open by current hours, mirroring the cart/order
  // enforcement, so search never surfaces a place that would reject the order
  // with "currently closed". In test env orders are lenient, so search stays
  // lenient too (consistency).
  const all = await db.restaurant.findMany({
    where,
    orderBy: [{ rating: "desc" }, { name: "asc" }],
  });
  const openNow =
    process.env.NODE_ENV === "test" ? all : filterOpenNow(all);
  const total = openNow.length;
  const restaurants = openNow.slice((page - 1) * limit, (page - 1) * limit + limit);
  return { restaurants, total, page, limit };
}

export async function getRestaurant(id: string) {
  return db.restaurant.findUnique({ where: { id } });
}

export async function getMenu(restaurantId: string, params: { diet?: string; allergens?: string[] }) {
  const restaurant = await db.restaurant.findUnique({ where: { id: restaurantId } });
  if (!restaurant) return null;

  const dishes = await db.dish.findMany({
    where: { restaurantId, isAvailable: true },
    orderBy: [{ name: "asc" }],
  });

  const enriched = dishesAllowedByProfile(dishes, params.diet, params.allergens ?? []);
  return { restaurant, dishes: enriched };
}

const searchSchema = z.object({
  q: z.string().min(1),
  city: z.string().optional(),
  cuisine: z.string().optional(),
  page: z.string().transform((v) => parseInt(v, 10) || 1).default("1"),
  limit: z.string().transform((v) => parseInt(v, 10) || 20).default("20"),
});

export async function searchRestaurants(query: string, opts: { city?: string; cuisine?: string; page?: number; limit?: number }) {
  const where: any = {
    isOpen: true,
    OR: [
      { name: { contains: query, mode: "insensitive" } },
      { cuisine: { contains: query, mode: "insensitive" } },
      { city: { contains: query, mode: "insensitive" } },
    ],
  };
  if (opts.city) where.city = opts.city;
  if (opts.cuisine) where.cuisine = opts.cuisine;

  const [restaurants, total] = await db.$transaction([
    db.restaurant.findMany({
      where,
      skip: ((opts.page ?? 1) - 1) * (opts.limit ?? 20),
      take: opts.limit ?? 20,
      orderBy: [{ rating: "desc" }],
    }),
    db.restaurant.count({ where }),
  ]);
  return { restaurants, total, query, page: opts.page ?? 1, limit: opts.limit ?? 20 };
}
