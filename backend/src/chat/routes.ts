import { Router } from "express";
import { authenticate, AuthRequest } from "../middleware/auth";
import { getHistory, clearHistory } from "./service";

const router = Router();

router.get("/history", authenticate, async (req: AuthRequest, res) => {
  const messages = await getHistory(req.user!.userId);
  res.json({ messages });
});

router.delete("/history", authenticate, async (req: AuthRequest, res) => {
  await clearHistory(req.user!.userId);
  res.json({ cleared: true });
});

export default router;
