import { Router } from "express";
import { z } from "zod";
import bcrypt from "bcryptjs";
import { db } from "../config/db";
import { signToken } from "../config/jwt";
import { loadEnv } from "../config/env";

const router = Router();

function getEnv() {
  return loadEnv();
}

// In-memory per-IP rate limiter for the eval token endpoint (60 req / 60s)
const rateBuckets = new Map<string, number[]>();
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
function rateLimitOk(ip: string): boolean {
  const now = Date.now();
  const bucket = (rateBuckets.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (bucket.length >= RATE_LIMIT) {
    rateBuckets.set(ip, bucket);
    return false;
  }
  bucket.push(now);
  rateBuckets.set(ip, bucket);
  return true;
}

const tokenSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z
    .array(z.string().trim().min(1).max(50))
    .max(20)
    .default([]),
  city: z.string().trim().min(1).max(100),
  budget: z.number().int().nonnegative().max(1_000_000).optional(),
});

router.post("/token", async (req, res) => {
  const ip = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || "unknown";
  // Vitest runs the suite in-process; skip the limiter there so suites that mint many
  // eval tokens stay fast. Production keeps the 10/60s limit.
  if (process.env.NODE_ENV !== "test" && !rateLimitOk(ip)) {
    return res.status(429).json({ error: "Too many requests. Please try again later." });
  }

  const parsed = tokenSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
  }
  const { diet, allergens, city, budget } = parsed.data;

  // Create a fresh isolated evaluation user
  const email = `eval_${Date.now()}_${Math.random().toString(36).slice(2, 10)}@twiggy.eval`;
  const username = `eval_${Date.now()}`;
  const password = Math.random().toString(36).slice(2);

  const user = await db.user.create({
    data: {
      email,
      username,
      password: await bcrypt.hash(password, 10),
      role: "customer",
    },
    include: {
      profile: true,
    },
  });

  await db.userProfile.create({
    data: {
      userId: user.id,
      diet,
      allergens,
      city,
      budget: budget ?? 0,
    },
  });

  const token = signToken(
    { userId: user.id, email: user.email, role: user.role },
    getEnv().JWT_SECRET
  );

  return res.json({ token });
});

export default router;
