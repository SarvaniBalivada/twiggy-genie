import { z } from "zod";
import { db } from "../config/db";
import { dishAllowedByDiet } from "./restaurants";

const paginationSchema = z.object({
  page: z.string().transform((v) => parseInt(v, 10) || 1).default("1"),
  limit: z.string().transform((v) => parseInt(v, 10) || 20).default("20"),
});

export async function listDishes(params: {
  restaurantId?: string;
  search?: string;
  city?: string;
  diet?: string | null;
  allergens?: string[];
  vegType?: string;
  jainFriendly?: boolean;
  minPrice?: number;
  maxPrice?: number;
  spiceLevel?: number;
  page?: number;
  limit?: number;
}) {
  const where: any = { isAvailable: true };
  if (params.restaurantId) where.restaurantId = params.restaurantId;
  if (params.city) where.restaurant = { city: params.city };
  if (params.search) {
    where.name = { contains: params.search, mode: "insensitive" };
  }
  if (params.vegType) where.vegType = params.vegType;
  if (params.jainFriendly !== undefined) where.jainFriendly = params.jainFriendly;
  if (params.minPrice != null || params.maxPrice != null) {
    where.price = {};
    if (params.minPrice != null) where.price.gte = params.minPrice;
    if (params.maxPrice != null) where.price.lte = params.maxPrice;
  }
  if (params.spiceLevel != null) where.spiceLevel = params.spiceLevel;

  const [dishes, total] = await db.$transaction([
    db.dish.findMany({
      where,
      include: { restaurant: true },
      skip: ((params.page ?? 1) - 1) * (params.limit ?? 20),
      take: params.limit ?? 20,
      orderBy: [{ rating: "desc" }, { name: "asc" }],
    }),
    db.dish.count({ where }),
  ]);

  // Server-side diet + allergen filtering (dish.allergens is Json, can't filter directly in Prisma)
  let result = dishes;
  if (params.diet || (params.allergens && params.allergens.length > 0)) {
    result = dishes.filter((d) => {
      const check = dishAllowedByDiet(d, params.diet ?? null, params.allergens ?? []);
      return check.allowed;
    });
  }

  return {
    dishes: result.map((d) => ({
      id: d.id,
      restaurantId: d.restaurantId,
      restaurantName: d.restaurant?.name,
      restaurantCity: d.restaurant?.city,
      name: d.name,
      vegType: d.vegType,
      jainFriendly: d.jainFriendly,
      spiceLevel: d.spiceLevel,
      allergens: Array.isArray(d.allergens) ? (d.allergens as unknown[]) : [],
      price: d.price,
      prepMinutes: d.prepMinutes,
      rating: d.rating,
      isAvailable: d.isAvailable,
    })),
    total: result.length,
    page: params.page ?? 1,
    limit: params.limit ?? 20,
  };
}

export async function getDish(id: string) {
  return db.dish.findUnique({ where: { id }, include: { restaurant: true } });
}

export async function searchDishes(query: string, opts: {
  page?: number;
  limit?: number;
  city?: string;
  diet?: string | null;
  allergens?: string[];
  maxPrice?: number;
  spiceLevel?: number;
} = {}) {
  return listDishes({
    search: query,
    city: opts.city,
    diet: opts.diet ?? null,
    allergens: opts.allergens ?? [],
    maxPrice: opts.maxPrice,
    spiceLevel: opts.spiceLevel,
    page: opts.page,
    limit: opts.limit,
  });
}

export function dishSafeForProfile(dish: any, diet: string | null | undefined, allergens: string[]) {
  return dishAllowedByDiet(dish, diet, allergens);
}
