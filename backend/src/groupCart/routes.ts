import { Router } from "express";
import { authenticate, AuthRequest } from "../middleware/auth";
import { db } from "../config/db";

const router = Router();

// Create a shared cart
router.post("/", authenticate, async (req: AuthRequest, res) => {
  const { city } = req.body || {};
  const token = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  const sharedCart = await db.sharedCart.create({
    data: { token, creatorId: req.user!.userId, city: city || null },
  });
  return res.json({ token: sharedCart.token, url: `/group/${sharedCart.token}` });
});

// View shared cart
router.get("/:token", async (req, res) => {
  const cart = await db.sharedCart.findUnique({
    where: { token: String(req.params.token) },
    include: { items: { include: { dish: { include: { restaurant: true } } } } },
  });
  if (!cart) return res.status(404).json({ error: "Shared cart not found" });
  return res.json({
    token: cart.token,
    city: cart.city,
    creatorId: cart.creatorId,
    items: cart.items.map((it) => ({
      id: it.id,
      dishId: it.dishId,
      dishName: it.dish.name,
      restaurantName: it.dish.restaurant.name,
      price: it.dish.price,
      quantity: it.quantity,
      subtotal: it.dish.price * it.quantity,
      addedBy: it.addedBy,
    })),
    total: cart.items.reduce((s, it) => s + it.dish.price * it.quantity, 0),
    itemCount: cart.items.reduce((s, it) => s + it.quantity, 0),
  });
});

// Add item to shared cart
router.post("/:token/add", authenticate, async (req: AuthRequest, res) => {
  const cart = await db.sharedCart.findUnique({ where: { token: String(req.params.token) } });
  if (!cart) return res.status(404).json({ error: "Shared cart not found" });
  const { dishId, quantity } = req.body;
  const dish = await db.dish.findUnique({ where: { id: dishId }, include: { restaurant: true } });
  if (!dish) return res.status(404).json({ error: "Dish not found" });
  const item = await db.sharedCartItem.create({
    data: { sharedCartId: cart.id, dishId, quantity: quantity || 1, addedBy: req.user!.userId },
  });
  return res.json({ item });
});

// SSE stream for live group cart updates
router.get("/:token/stream", async (req, res) => {
  const token = String(req.params.token);
  const cart = await db.sharedCart.findUnique({ where: { token } });
  if (!cart) return res.status(404).json({ error: "Shared cart not found" });

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  let lastCount = -1;
  const interval = setInterval(async () => {
    try {
      const c = await db.sharedCart.findUnique({
        where: { token },
        include: { items: { include: { dish: true } } },
      });
      if (!c) { clearInterval(interval); res.end(); return; }
      const count = c.items.reduce((s, it) => s + it.quantity, 0);
      if (count !== lastCount) {
        lastCount = count;
        const payload = {
          items: c.items.map((it) => ({
            id: it.id,
            dishId: it.dishId,
            dishName: it.dish.name,
            price: it.dish.price,
            quantity: it.quantity,
            subtotal: it.dish.price * it.quantity,
            addedBy: it.addedBy,
          })),
          total: c.items.reduce((s, it) => s + it.dish.price * it.quantity, 0),
          itemCount: count,
        };
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    } catch {
      clearInterval(interval);
      res.end();
    }
  }, 2000);

  req.on("close", () => clearInterval(interval));
});

export default router;
