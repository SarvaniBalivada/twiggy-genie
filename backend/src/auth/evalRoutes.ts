import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { z } from "zod";
import { db } from "../config/db";
import { signToken } from "../config/jwt";
import { loadEnv } from "../config/env";

const router = Router();

const evalProfileSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
  allergens: z.array(z.string()).optional().default([]),
  city: z.string().min(1),
  budget: z.number().int().optional().default(500),
});

router.post("/token", async (req, res) => {
  try {
    const parsed = evalProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
    }
    const { diet, allergens, city, budget } = parsed.data;

    const username = `eval_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const email = `${username}@example.com`;
    const password = crypto.randomBytes(16).toString("hex");
    const saltRounds = loadEnv().BCRYPT_SALT_ROUNDS;
    const passwordHash = await bcrypt.hash(password, saltRounds);

    const user = await db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: { email, username, password: passwordHash },
        select: { id: true, email: true, username: true, role: true },
      });
      await tx.userProfile.create({
        data: {
          userId: created.id,
          diet,
          allergens,
          budget,
          city,
        },
      });
      return created;
    });

    const token = signToken(
      { userId: user.id, email: user.email, role: user.role },
      loadEnv().JWT_SECRET
    );

    return res.status(201).json({ token, userId: user.id, profile: { diet, allergens, city, budget } });
  } catch (err) {
    console.error("eval token error", err);
    return res.status(500).json({ error: "Failed to create eval user" });
  }
});

export default router;