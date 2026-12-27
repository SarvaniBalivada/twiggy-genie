import { Router } from "express";
import { authenticate, AuthRequest } from "../middleware/auth";
import { getHistory, clearHistory, saveMessage } from "./service";

const router = Router();

router.post("/message", authenticate, async (req: AuthRequest, res) => {
  const { role, content, toolCalls } = req.body ?? {};
  if (!role || typeof content !== "string") {
    return res.status(400).json({ error: "role and content are required" });
  }
  const msg = await saveMessage(req.user!.userId, role, content, toolCalls ?? []);
  res.json({ message: msg });
});

router.get("/history", authenticate, async (req: AuthRequest, res) => {
  const messages = await getHistory(req.user!.userId);
  res.json({ messages });
});

router.delete("/history", authenticate, async (req: AuthRequest, res) => {
  await clearHistory(req.user!.userId);
  res.json({ cleared: true });
});

export default router;
