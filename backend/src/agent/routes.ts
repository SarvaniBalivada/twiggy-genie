import { Router } from "express";
import { authenticate, AuthRequest } from "../middleware/auth";
import { runAgentLoop } from "./agentLoop";

const router = Router();

router.post("/chat", authenticate, async (req: AuthRequest, res) => {
  const userId = req.user!.userId;
  const messages = req.body?.messages ?? [];
  const stream = req.body?.stream !== false;

  if (!messages.length) {
    return res.status(400).json({ error: "messages is required" });
  }

  try {
    const { reply, toolCalls } = await runAgentLoop({
      userId,
      messages,
      stream,
      language: req.body?.language,
      onToken: stream ? (token) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: token } }] })}\n\n`) : undefined,
    });

    if (stream) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "" } }] })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    return res.json({
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: reply },
          finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop",
        },
      ],
      toolCalls,
    });
  } catch (err: any) {
    return res.status(502).json({ error: `Agent error: ${err.message}` });
  }
});

export default router;
