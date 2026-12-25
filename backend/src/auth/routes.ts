import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { db } from "../config/db";
import { signToken } from "../config/jwt";
import { loadEnv } from "../config/env";
import { authenticate, AuthRequest } from "../middleware/auth";

const router = Router();

function getEnv() {
  return loadEnv();
}

const registerSchema = z.object({
  email: z.string().email(),
  username: z.string().min(2).max(50),
  password: z.string().min(6),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post("/register", async (req, res) => {
  const saltRounds = getEnv().BCRYPT_SALT_ROUNDS;
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
  }
  const { email, username, password } = parsed.data;

  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    return res.status(409).json({ error: "Email already registered" });
  }

  const passwordHash = await bcrypt.hash(password, saltRounds);
  const user = await db.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: { email, username, password: passwordHash },
      select: { id: true, email: true, username: true, role: true, createdAt: true },
    });
    await tx.userProfile.create({
      data: { userId: created.id },
    });
    return created;
  });

  const token = signToken(
    { userId: user.id, email: user.email, role: user.role },
    getEnv().JWT_SECRET
  );

  return res.status(201).json({ user, token });
});

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
  }
  const { email, password } = parsed.data;

  const user = await db.user.findUnique({ where: { email } });
  if (!user) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const token = signToken(
    { userId: user.id, email: user.email, role: user.role },
    getEnv().JWT_SECRET
  );

  return res.json({
    user: { id: user.id, email: user.email, username: user.username, role: user.role },
    token,
  });
});

router.get("/me", authenticate, async (req: AuthRequest, res) => {
  try {
    const user = await db.user.findUnique({
      where: { id: req.user!.userId },
      include: {
        profile: true,
        addresses: { orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] },
      },
    });
    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    return res.json({ user });
  } catch (err) {
    return res.status(500).json({ error: "Failed to load profile" });
  }
});

export default router;
