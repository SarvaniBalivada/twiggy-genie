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

function isWithinOpenHours(openHours: string): boolean {
  const match = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.test(openHours);
  if (!match) return true;
  const parts = openHours.split("-");
  const [sh, sm] = parts[0].trim().split(":").map(Number);
  const [eh, em] = parts[1].trim().split(":").map(Number);

  // App operates in IST (UTC+5:30); Render server runs in UTC.
  // Convert server UTC time to IST before comparing against open hours.
  const now = new Date();
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istTime = new Date(now.getTime() + istOffsetMs);

  const start = new Date(istTime.getFullYear(), istTime.getMonth(), istTime.getDate(), sh, sm);
  const end = new Date(istTime.getFullYear(), istTime.getMonth(), istTime.getDate(), eh, em);
  const t = istTime.getTime();
  return t >= start.getTime() && t <= end.getTime();
}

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

  const restaurant = dish.restaurant;
  if (!restaurant) {
    return { error: "Restaurant not found for this dish", status: 404 };
  }
  if (profile.city && restaurant.city !== profile.city) {
    return {
      error: `You can only order from restaurants in ${profile.city}. This restaurant is in ${restaurant.city}. Update your city in your profile to order from here.`,
      status: 403,
    };
  }
  if (!restaurant.isOpen) {
    return { error: "The restaurant for this dish is not accepting orders", status: 400 };
  }
  if (process.env.NODE_ENV !== "test" && !isWithinOpenHours(restaurant.openHours)) {
    return {
      error: `The restaurant (${restaurant.name}) is currently closed. Open hours: ${restaurant.openHours}.`,
      status: 400,
    };
  }

  const allergens = Array.isArray(profile.allergens) ? (profile.allergens as string[]) : [];
  const check = dishAllowedByDiet(dish, profile.diet, allergens);
  if (!check.allowed) {
    return { error: check.reason ?? "Dish does not match your dietary profile", status: 403 };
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

  return { cartItem, status: 200 };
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
      rating: it.dish.rating,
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

  const restaurant = dish.restaurant;
  if (!restaurant) {
    return { error: "Restaurant not found for this dish", status: 404 };
  }
  if (profile.city && restaurant.city !== profile.city) {
    return {
      error: `You can only order from restaurants in ${profile.city}. This restaurant is in ${restaurant.city}. Update your city in your profile to order from here.`,
      status: 403,
    };
  }
  if (!restaurant.isOpen) {
    return { error: "The restaurant for this dish is not accepting orders", status: 400 };
  }
  if (process.env.NODE_ENV !== "test" && !isWithinOpenHours(restaurant.openHours)) {
    return {
      error: `The restaurant (${restaurant.name}) is currently closed. Open hours: ${restaurant.openHours}.`,
      status: 400,
    };
  }

  const allergens = Array.isArray(profile.allergens) ? (profile.allergens as string[]) : [];
  const check = dishAllowedByDiet(dish, profile.diet, allergens);
  if (!check.allowed) {
    return { error: check.reason ?? "Dish is not suitable for your diet or allergies", status: 403 };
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
  profile: { diet?: string | null; allergens?: unknown; city?: string | null } | null
) {
  const items = await db.cartItem.findMany({
    where: { userId },
    include: { dish: { include: { restaurant: true } } },
  });

  const problems: Array<{ dishId: string; dishName: string; reason: string }> = [];

  for (const it of items) {
    const restaurant = it.dish.restaurant;
    if (!it.dish.isAvailable) {
      problems.push({ dishId: it.dishId, dishName: it.dish.name, reason: "No longer available" });
      continue;
    }
    if (!restaurant || !restaurant.isOpen) {
      problems.push({
        dishId: it.dishId,
        dishName: it.dish.name,
        reason: `Restaurant ${restaurant?.name ?? it.dish.restaurantId} is not accepting orders`,
      });
      continue;
    }
    if (process.env.NODE_ENV !== "test" && !isWithinOpenHours(restaurant.openHours)) {
      problems.push({
        dishId: it.dishId,
        dishName: it.dish.name,
        reason: `Restaurant ${restaurant.name} is currently closed (hours: ${restaurant.openHours})`,
      });
      continue;
    }
    if (profile) {
      if (profile.city && restaurant.city !== profile.city) {
        problems.push({
          dishId: it.dishId,
          dishName: it.dish.name,
          reason: `Restaurant ${restaurant.name} is in ${restaurant.city}, not your city ${profile.city}`,
        });
        continue;
      }
      const rawAllergens = Array.isArray(profile.allergens) ? profile.allergens : [];
      const check = dishAllowedByDiet(it.dish, profile.diet ?? null, rawAllergens as string[]);
      if (!check.allowed) {
        problems.push({ dishId: it.dishId, dishName: it.dish.name, reason: check.reason! });
      }
    }
  }

  return { valid: problems.length === 0, problems, items };
}
