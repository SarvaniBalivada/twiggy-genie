import { Router } from "express";
import { z } from "zod";
import { db } from "../config/db";
import { authenticate, AuthRequest } from "../middleware/auth";
import { previewOrder, placeOrder, orderHistory, getOrder, cancelOrder, startOrderStatusSimulator } from "./service";
import { validateCart } from "../cart/service";

const router = Router();

const placeSchema = z.object({
  confirmationId: z.string().min(1),
  highValueConfirmed: z.boolean().optional(),
  budget: z.number().int().nonnegative().optional(),
});

const previewBodySchema = z.object({
  budget: z.number().int().nonnegative().optional(),
});

router.post("/preview", authenticate, async (req: AuthRequest, res) => {
  const parsed = previewBodySchema.safeParse(req.body || {});
  const budget = parsed.success ? parsed.data.budget : undefined;
  const result = await previewOrder(req.user!.userId, { budget });
  if ("error" in result) {
    return res.status(result.status!).json({ error: result.error, problems: result.problems });
  }
  return res.json(result);
});

router.post("/place", authenticate, async (req: AuthRequest, res) => {
  const parsed = placeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "confirmationId is required" });
  }
  const result = await placeOrder(req.user!.userId, parsed.data.confirmationId, {
    highValueConfirmed: parsed.data.highValueConfirmed === true,
    budget: parsed.data.budget,
  });
  if ("error" in result) {
    return res.status(result.status!).json({ error: result.error });
  }
  return res.json({ order: result.order, eta: result.eta });
});

router.get("/history", authenticate, async (req: AuthRequest, res) => {
  const orders = await orderHistory(req.user!.userId);
  return res.json({ orders });
});

router.get("/:orderId", authenticate, async (req: AuthRequest, res) => {
  const { orderId } = req.params;
  const orderIdStr = Array.isArray(orderId) ? orderId[0] : orderId;
  const order = await getOrder(orderIdStr, req.user!.userId);
  if (!order) {
    return res.status(404).json({ error: "Order not found" });
  }
  return res.json({ order });
});

router.post("/:orderId/cancel", authenticate, async (req: AuthRequest, res) => {
  const { orderId } = req.params;
  const orderIdStr = Array.isArray(orderId) ? orderId[0] : orderId;
  const result = await cancelOrder(orderIdStr, req.user!.userId);
  if ("error" in result) {
    return res.status(result.status!).json({ error: result.error });
  }
  return res.json({ order: result.order });
});

router.get("/cart/validate", authenticate, async (req: AuthRequest, res) => {
  const profile = await db.userProfile.findUnique({
    where: { userId: req.user!.userId },
  });
  const result = await validateCart(req.user!.userId, profile || null);
  return res.json(result);
});

export default router;

// SSE endpoint for live order tracking
router.get('/:id/stream', authenticate, async (req: AuthRequest, res) => {
  const orderId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const userId = req.user!.userId;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendStatus = async () => {
    const order = await db.order.findFirst({ where: { id: orderId, userId } });
    if (order) {
      res.write('data: ' + JSON.stringify({ orderId: order.id, status: order.status, updatedAt: order.updatedAt }) + '\n\n');
      if (order.status === 'DELIVERED' || order.status === 'CANCELLED') {
        res.end();
        return true;
      }
    }
    return false;
  };

  const done = await sendStatus();
  if (done) return;

  const interval = setInterval(async () => {
    const finished = await sendStatus();
    if (finished) clearInterval(interval);
  }, 3000);

  req.on('close', () => clearInterval(interval));
});

export { startOrderStatusSimulator };
