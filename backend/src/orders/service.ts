import { z } from "zod";
import { db } from "../config/db";
import { loadEnv } from "../config/env";
import { dishAllowedByDiet } from "../services/restaurants";

const ORDER_STATUSES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
type OrderStatus = (typeof ORDER_STATUSES)[number];

const NEXT_STAGE: Record<OrderStatus, OrderStatus> = {
  PLACED: "ACCEPTED",
  ACCEPTED: "PREPARING",
  PREPARING: "OUT_FOR_DELIVERY",
  OUT_FOR_DELIVERY: "DELIVERED",
  DELIVERED: "DELIVERED",
};

const travelSpeedKmh = (): number => {
  const speed = Number(loadEnv().ETA_TRAVEL_SPEED_KMH);
  return speed > 0 ? speed : 20;
};

const STAGE_DELAY_MS = parseInt(process.env.ORDER_STAGE_DELAY_MS ?? "6000", 10) || 6000;

// Effective budget = strictest cap of the profile default and any per-request budget
// (0 means unlimited). A user's explicit "under X" must not be silently raised.
function resolveBudget(profileBudget: number, requested?: number): number {
  const caps: number[] = [];
  if (typeof requested === "number" && requested > 0) caps.push(requested);
  if (profileBudget > 0) caps.push(profileBudget);
  return caps.length ? Math.min(...caps) : 0;
}

const previewSchema = z.object({
  confirmationId: z.string().optional(),
});

export async function previewOrder(userId: string, opts: { budget?: number } = {}) {
  const cart = await db.cartItem.findMany({
    where: { userId },
    include: { dish: { include: { restaurant: true } } },
    orderBy: { createdAt: "asc" },
  });

  if (cart.length === 0) {
    return { error: "Cart is empty", status: 400 };
  }

  const problems: Array<{ dishId: string; dishName: string; reason: string }> = [];
  let total = 0;
  let maxPrep = 0;

  for (const it of cart) {
    if (!it.dish.isAvailable) {
      problems.push({ dishId: it.dishId, dishName: it.dish.name, reason: "No longer available" });
      continue;
    }
    const restaurant = it.dish.restaurant;
    if (!restaurant.isOpen) {
      problems.push({
        dishId: it.dishId,
        dishName: it.dish.name,
        reason: `${restaurant.name} is not accepting orders`,
      });
      continue;
    }
    total += it.dish.price * it.quantity;
    if (it.dish.prepMinutes > maxPrep) maxPrep = it.dish.prepMinutes;
  }

  if (problems.length > 0) {
    return { error: "Cart validation failed", problems, status: 400 };
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    include: { profile: true, addresses: { where: { isDefault: true }, take: 1 } },
  });
  if (!user) {
    return { error: "User not found", status: 404 };
  }

  const diet = user.profile?.diet ?? null;
  const allergens = Array.isArray(user.profile?.allergens) ? (user.profile.allergens as string[]) : [];
  const dietWarnings: string[] = [];
  for (const it of cart) {
    const check = dishAllowedByDiet(it.dish, diet, allergens);
    if (!check.allowed) {
      dietWarnings.push(`${it.dish.name}: ${check.reason}`);
    }
  }
  // Diet/allergen mismatches are surfaced as warnings, not hard blocks,
  // so the user can decide whether to proceed.
  const warnings = dietWarnings;

  // Budget rules (enforced server-side, never silent):
  // - total must not silently exceed the effective budget (profile default and/or
  //   a per-request cap from the user's message, whichever is stricter)
  // - total above ₹2000 requires explicit additional confirmation
  const budget = resolveBudget(
    typeof user?.profile?.budget === "number" ? user.profile.budget : 0,
    opts.budget
  );
  const exceedsBudget = budget > 0 && total > budget;
  const requiresHighValueConfirm = total > 2000 || exceedsBudget;

  let eta: { etaMinutes: number; prepMinutes: number; travelMinutes: number; distanceKm: number; estimate: boolean } | null = null;
  const address = user.addresses[0];
  if (address && typeof address.latitude === "number" && typeof address.longitude === "number") {
    const restaurantsById = new Map(cart.map((it) => [it.dish.restaurantId, it.dish.restaurant]));
    // multi-restaurant cart: use the farthest restaurant for conservative ETA
    let farthest = 0;
    let travel = 0;
    let prep = 0;
    for (const it of cart) {
      const r = it.dish.restaurant;
      const d = haversineKm(address.latitude, address.longitude, r.latitude, r.longitude);
      if (d > farthest) {
        farthest = d;
        travel = Math.ceil((d / travelSpeedKmh()) * 60);
        prep = it.dish.prepMinutes;
      }
    }
    eta = { etaMinutes: Math.ceil(prep + travel), prepMinutes: prep, travelMinutes: travel, distanceKm: Math.round(farthest * 100) / 100, estimate: true };
  }

  const confirmationId = `conf_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15 minutes

  const cartSnapshot = cart.map((it) => ({
    dishId: it.dishId,
    dishName: it.dish.name,
    restaurantId: it.dish.restaurantId,
    restaurantName: it.dish.restaurant.name,
    quantity: it.quantity,
    price: it.dish.price,
    subtotal: it.dish.price * it.quantity,
  }));

const confirmation = await db.orderConfirmation.create({
    data: {
      userId,
      confirmationId,
      cartSnapshot,
      total,
      budget,
      expiresAt,
      used: false,
    },
  });

  // invalidate any previous unused confirmations for this user
  await db.orderConfirmation.updateMany({
    where: { userId, used: false, id: { not: confirmation.id } },
    data: { used: true },
  });

  return {
    confirmationId,
    expiresAt,
    total,
    items: cartSnapshot,
    eta,
    address: address ? { label: address.label, address: address.address, city: address.city } : null,
    budget: budget > 0 ? budget : null,
    exceedsBudget,
    requiresHighValueConfirm,
    warnings: warnings.length > 0 ? warnings : undefined,
    note: "ETA is an estimate based on preparation time and straight-line distance, not live traffic.",
  };
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

class OrderError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function placeOrder(
  userId: string,
  confirmationId: string,
  opts: { highValueConfirmed?: boolean; budget?: number } = {}
) {
  try {
    return await db.$transaction(async (tx) => {
      const now = new Date();
      const confirmation = await tx.orderConfirmation.findUnique({ where: { confirmationId } });
      if (!confirmation) throw new OrderError("Invalid confirmation ID", 404);
      if (confirmation.userId !== userId) throw new OrderError("Confirmation does not belong to you", 403);
      if (new Date(confirmation.expiresAt) <= now) throw new OrderError("Confirmation expired", 410);

      // ATOMIC single-use claim: only one concurrent caller can flip used:false -> used:true
      const claimed = await tx.orderConfirmation.updateMany({
        where: { id: confirmation.id, used: false, expiresAt: { gt: now } },
        data: { used: true, usedAt: now },
      });
      if (claimed.count === 0) throw new OrderError("Confirmation already used or expired", 409);

      const snapshot = confirmation.cartSnapshot as Array<{ dishId: string; dishName: string; restaurantId: string; restaurantName?: string; quantity: number; price: number; subtotal: number }>;

      const cart = await tx.cartItem.findMany({
        where: { userId },
        include: { dish: { include: { restaurant: true } } },
      });

      if (cart.length !== snapshot.length) throw new OrderError("Cart changed since preview. Please preview again.", 409);
      for (const it of cart) {
        const s = snapshot.find((x) => x.dishId === it.dishId);
        if (!s || s.quantity !== it.quantity || s.price !== it.dish.price) {
          throw new OrderError("Cart changed since preview. Please preview again.", 409);
        }
        if (!it.dish.isAvailable || !it.dish.restaurant.isOpen) {
          throw new OrderError(`Item ${it.dish.name} is no longer available`, 409);
        }
      }

      const user = await tx.user.findUnique({
        where: { id: userId },
        include: { profile: true, addresses: { where: { isDefault: true }, take: 1 } },
      });
      if (!user) throw new OrderError("User not found", 404);

      const diet = user.profile?.diet ?? null;
      const allergens = Array.isArray(user.profile?.allergens) ? (user.profile.allergens as string[]) : [];
      for (const it of cart) {
        const check = dishAllowedByDiet(it.dish, diet, allergens);
        if (!check.allowed) throw new OrderError(`Item ${it.dish.name} violates restrictions: ${check.reason}`, 409);
      }

      const budget = resolveBudget(
        confirmation.budget ?? (typeof user.profile?.budget === "number" ? user.profile.budget : 0),
        opts.budget
      );
      const exceedsBudget = budget > 0 && confirmation.total > budget;
      const requiresHighValueConfirm = confirmation.total > 2000 || exceedsBudget;
      if (requiresHighValueConfirm && !opts.highValueConfirmed) {
        throw new OrderError(
          exceedsBudget
            ? `Order total ₹${confirmation.total} exceeds your budget of ₹${budget}. Confirm to proceed.`
            : `Order total ₹${confirmation.total} exceeds ₹2,000. Confirm to proceed.`,
          409
        );
      }

      const address = user.addresses[0];
      let eta = null;
      if (address && typeof address.latitude === "number" && typeof address.longitude === "number") {
        const restaurants = cart.map((it) => it.dish.restaurant);
        let farthest = 0;
        let prep = 0;
        for (const r of restaurants) {
          const d = haversineKm(address.latitude, address.longitude, r.latitude, r.longitude);
          if (d > farthest) {
            farthest = d;
            prep = cart.find((it) => it.dish.restaurantId === r.id)!.dish.prepMinutes;
          }
        }
        eta = { etaMinutes: Math.ceil(prep + (farthest / travelSpeedKmh()) * 60), prepMinutes: prep, travelMinutes: Math.ceil((farthest / travelSpeedKmh()) * 60), distanceKm: Math.round(farthest * 100) / 100, estimate: true };
      }

      const order = await tx.order.create({
        data: {
          userId,
          status: "PLACED",
          totalAmount: confirmation.total,
          deliveryETA: eta?.etaMinutes ?? null,
          addressSnapshot: address
            ? { label: address.label, address: address.address, city: address.city, lat: address.latitude, lng: address.longitude }
            : {},
        },
      });
      for (const s of snapshot) {
await tx.orderItem.create({
            data: {
              orderId: order.id,
              dishId: s.dishId,
              dishName: s.dishName,
              restaurantId: s.restaurantId,
              restaurantName: s.restaurantName,
              quantity: s.quantity,
              price: s.price,
              subtotal: s.subtotal,
            },
          });
      }
      await tx.cartItem.deleteMany({ where: { userId } });

      const orderWithItems = await tx.order.findUnique({ where: { id: order.id }, include: { items: true } });
      return { order: orderWithItems, eta, confirmationUsed: confirmationId };
    });
  } catch (e: any) {
    console.error("placeOrder failed", { userId, confirmationId, error: e.message, stack: e.stack });
    if (e instanceof OrderError) return { error: e.message, status: e.status };
    throw e;
  }
}

export async function orderHistory(userId: string) {
  return db.order.findMany({
    where: { userId },
    include: { items: true },
    orderBy: { placedAt: "desc" },
  });
}

export async function getOrder(orderId: string, userId: string) {
  const order = await db.order.findFirst({
    where: { id: orderId, userId },
    include: { items: true },
  });
  if (!order) return null;
  return order;
}

export async function cancelOrder(orderId: string, userId: string) {
  const order = await db.order.findFirst({ where: { id: orderId, userId } });
  if (!order) return { error: "Order not found", status: 404 };
  if (order.status === "DELIVERED" || order.status === "CANCELLED") {
    return { error: "Order cannot be cancelled", status: 400 };
  }
  const updated = await db.order.update({
    where: { id: orderId },
    data: { status: "CANCELLED" },
    include: { items: true },
  });

  // Cancelled orders free the cart for the user
  await db.cartItem.deleteMany({ where: { userId } });

  return { order: updated };
}

export async function getUserUsual(userId: string) {
  const orders = await db.order.findMany({
    where: { userId },
    include: { items: true },
    orderBy: { placedAt: 'desc' },
    take: 5,
  });
  const dishCounts: Record<string, { name: string; count: number; restaurant: string }> = {};
  for (const order of orders) {
    for (const item of order.items) {
      if (!dishCounts[item.dishId]) {
        dishCounts[item.dishId] = { name: item.dishName, count: 0, restaurant: item.restaurantName || '' };
      }
      dishCounts[item.dishId].count += item.quantity;
    }
  }
  const sorted = Object.entries(dishCounts).sort((a, b) => b[1].count - a[1].count);
  return sorted.slice(0, 5).map(([id, info]) => ({ dishId: id, ...info }));
}

export function startOrderStatusSimulator() {
  setInterval(async () => {
    const now = new Date();
    for (const status of ORDER_STATUSES.slice(0, 4)) {
      const next = NEXT_STAGE[status];
      const orders = await db.order.findMany({
        where: { status },
      });
      for (const order of orders) {
        const elapsed = now.getTime() - new Date(order.updatedAt).getTime();
        if (elapsed >= STAGE_DELAY_MS) {
          // Atomic update: only advance if status hasn't changed (e.g. cancelled) since fetch
          await db.order.updateMany({
            where: { id: order.id, status: order.status },
            data: { status: next, updatedAt: now },
          });
        }
      }
    }
  }, STAGE_DELAY_MS / 2);
}
