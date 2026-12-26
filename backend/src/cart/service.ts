import { z } from "zod";
import { db } from "../config/db";
import { getDish } from "../services/dishes";
import { getRestaurant } from "../services/restaurants";
import { calculateETA } from "../services/eta";
import { dishAllowedByDiet } from "../services/restaurants";

const addItemSchema = z.object({
  dishId: z.string().min(1),
  quantity: z.number().int().positive().max(50).default(1),
});

export async function addToCart(userId: string, body: any) {
  const parsed = addItemSchema.safeParse(body);
  if (!parsed.success) {
    return { error: "Invalid input", details: parsed.error.flatten(), status: 400 };
  }
  const { dishId, quantity } = parsed.data;

  const dish = await getDish(dishId);
  if (!dish) {
    return { error: "Dish not found", status: 404 };
  }
  if (!dish.isAvailable) {
    return { error: "Dish is not available", status: 400 };
  }

  const profile = await db.userProfile.findUnique({ where: { userId } });
  if (!profile) {
    return {
      error: "Complete your dietary profile (diet, allergens, budget) before adding food to your cart",
      status: 409,
    };
  }
  const allergens = Array.isArray(profile.allergens) ? (profile.allergens as string[]) : [];
  const check = dishAllowedByDiet(dish, profile.diet, allergens);
  let warning: string | undefined;
  if (!check.allowed) {
    warning = check.reason ?? "Dish may not match your dietary profile";
  }
  if (!dish.restaurant || !dish.restaurant.isOpen) {
    return { error: "The restaurant for this dish is not accepting orders", status: 400 };
  }

  const existing = await db.cartItem.findUnique({
    where: { userId_dishId: { userId, dishId } },
  });

  const cartItem = await db.cartItem.upsert({
    where: { userId_dishId: { userId, dishId } },
    create: { userId, dishId, quantity },
    update: { quantity: existing ? existing.quantity + quantity : quantity },
    include: { dish: true },
  });

  return { cartItem, warning, status: 200 };
}

export async function viewCart(userId: string) {
  const items = await db.cartItem.findMany({
    where: { userId },
    include: { dish: { include: { restaurant: true } } },
    orderBy: { createdAt: "asc" },
  });

  const subtotal = items.reduce((sum, it) => sum + it.dish.price * it.quantity, 0);

  return {
    items: items.map((it) => ({
      id: it.id,
      dishId: it.dishId,
      dishName: it.dish.name,
      restaurantId: it.dish.restaurantId,
      restaurantName: it.dish.restaurant.name,
      quantity: it.quantity,
      price: it.dish.price,
      subtotal: it.dish.price * it.quantity,
    })),
    subtotal,
    total: subtotal,
    itemCount: items.reduce((sum, it) => sum + it.quantity, 0),
  };
}

export async function updateCartItem(userId: string, dishId: string, quantity: number) {
  if (quantity <= 0) {
    await db.cartItem.deleteMany({ where: { userId, dishId } });
    return { removed: true };
  }
  const dish = await getDish(dishId);
  if (!dish) {
    return { error: "Dish not found", status: 404 };
  }
  if (!dish.isAvailable) {
    return { error: "Dish is not available", status: 400 };
  }

  const profile = await db.userProfile.findUnique({ where: { userId } });
  if (!profile) {
    return {
      error: "Complete your dietary profile (diet, allergens, budget) before updating your cart",
      status: 409,
    };
  }
  const allergens = Array.isArray(profile.allergens) ? (profile.allergens as string[]) : [];
  const check = dishAllowedByDiet(dish, profile.diet, allergens);
  if (!check.allowed) {
    return { error: check.reason ?? "Dish is not suitable for your diet or allergies", status: 403 };
  }
  if (!dish.restaurant || !dish.restaurant.isOpen) {
    return { error: "The restaurant for this dish is not accepting orders", status: 400 };
  }

  const item = await db.cartItem.updateMany({
    where: { userId, dishId },
    data: { quantity },
  });
  if (item.count === 0) {
    return { error: "Item not in cart", status: 404 };
  }
  return { updated: true };
}

export async function removeFromCart(userId: string, dishId: string) {
  const item = await db.cartItem.findFirst({ where: { userId, dishId } });
  if (!item) {
    return { error: "Item not in cart", status: 404 };
  }
  await db.cartItem.delete({ where: { id: item.id } });
  return { removed: true };
}

export async function clearCart(userId: string) {
  await db.cartItem.deleteMany({ where: { userId } });
  return { cleared: true };
}

export async function validateCart(
  userId: string,
  profile: { diet?: string | null; allergens?: unknown } | null
) {
  const items = await db.cartItem.findMany({
    where: { userId },
    include: { dish: true },
  });

  const problems: Array<{ dishId: string; dishName: string; reason: string }> = [];

  for (const it of items) {
    if (!it.dish.isAvailable) {
      problems.push({ dishId: it.dishId, dishName: it.dish.name, reason: "No longer available" });
      continue;
    }
    const restaurant = await db.restaurant.findUnique({ where: { id: it.dish.restaurantId } });
    if (!restaurant || !restaurant.isOpen) {
      problems.push({
        dishId: it.dishId,
        dishName: it.dish.name,
        reason: `Restaurant ${restaurant?.name ?? it.dish.restaurantId} is not accepting orders`,
      });
      continue;
    }
    if (profile) {
      const rawAllergens = Array.isArray(profile.allergens) ? profile.allergens : [];
      const check = dishAllowedByDiet(it.dish, profile.diet ?? null, rawAllergens as string[]);
      if (!check.allowed) {
        problems.push({ dishId: it.dishId, dishName: it.dish.name, reason: check.reason! });
      }
    }
  }

  return { valid: problems.length === 0, problems, items };
}
