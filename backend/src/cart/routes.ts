import { Router } from "express";
import { z } from "zod";
import { authenticate, AuthRequest } from "../middleware/auth";
import { addToCart, viewCart, updateCartItem, removeFromCart, clearCart, validateCart } from "../cart/service";
import { db } from "../config/db";

const router = Router();

router.post("/", authenticate, async (req: AuthRequest, res) => {
  const result = await addToCart(req.user!.userId, req.body);
  if ("error" in result) {
    return res.status(result.status!).json({ error: result.error, details: result.details });
  }
  return res.status(200).json({ ...result.cartItem, warning: result.warning });
});

router.get("/", authenticate, async (req: AuthRequest, res) => {
  const cart = await viewCart(req.user!.userId);
  return res.json(cart);
});

router.patch("/:dishId", authenticate, async (req: AuthRequest, res) => {
  const { dishId } = req.params;
  const dishIdStr = Array.isArray(dishId) ? dishId[0] : dishId;
  const parsed = z.object({ quantity: z.number().int().nonnegative() }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "quantity is required" });
  }
  const result = await updateCartItem(req.user!.userId, dishIdStr, parsed.data.quantity);
  if ("error" in result) {
    return res.status(result.status!).json({ error: result.error });
  }
  return res.json(result);
});

router.delete("/:dishId", authenticate, async (req: AuthRequest, res) => {
  const { dishId } = req.params;
  const dishIdStr = Array.isArray(dishId) ? dishId[0] : dishId;
  const result = await removeFromCart(req.user!.userId, dishIdStr);
  if ("error" in result) {
    return res.status(result.status!).json({ error: result.error });
  }
  return res.json({ removed: true });
});

router.delete("/", authenticate, async (req: AuthRequest, res) => {
  await clearCart(req.user!.userId);
  return res.json({ cleared: true });
});

router.get("/validate", authenticate, async (req: AuthRequest, res) => {
  const profile = await db.userProfile.findUnique({
    where: { userId: req.user!.userId },
  });
  const result = await validateCart(req.user!.userId, profile);
  return res.json(result);
});

export default router;
