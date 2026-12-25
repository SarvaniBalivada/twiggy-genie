import { Router } from "express";
import { z } from "zod";
import { authenticate, AuthRequest } from "../middleware/auth";
import { db } from "../config/db";

const router = Router();

const updateProfileSchema = z.object({
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).optional(),
  allergens: z.array(z.string()).optional(),
  budget: z.number().int().nonnegative().optional(),
  city: z.string().optional(),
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

router.patch("/profile", authenticate, async (req: AuthRequest, res) => {
  const parsed = updateProfileSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
  }
  const data = parsed.data;

  const user = await db.user.findUnique({ where: { id: req.user!.userId } });
  if (!user) {
    return res.status(404).json({ error: "User not found" });
  }

  const profile = await db.userProfile.upsert({
    where: { userId: user.id },
    create: {
      userId: user.id,
      diet: data.diet ?? "nonveg",
      allergens: data.allergens ?? [],
      budget: data.budget ?? 0,
      city: data.city ?? null,
    },
    update: {
      diet: data.diet,
      allergens: data.allergens,
      budget: data.budget,
      city: data.city,
    },
  });

  return res.json({ profile });
});

const addressSchema = z.object({
  label: z.string().optional(),
  address: z.string().min(1),
  city: z.string().optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  isDefault: z.boolean().optional(),
});

router.post("/addresses", authenticate, async (req: AuthRequest, res) => {
  const parsed = addressSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
  }
  const { label, address, city, latitude, longitude, isDefault } = parsed.data;

  if (isDefault) {
    await db.deliveryAddress.updateMany({
      where: { userId: req.user!.userId },
      data: { isDefault: false },
    });
  }

  const addr = await db.deliveryAddress.create({
    data: {
      userId: req.user!.userId,
      label: label ?? "Home",
      address,
      city,
      latitude,
      longitude,
      isDefault: isDefault ?? false,
    },
  });
  return res.status(201).json({ address: addr });
});

router.get("/addresses", authenticate, async (req: AuthRequest, res) => {
  const addresses = await db.deliveryAddress.findMany({
    where: { userId: req.user!.userId },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
  return res.json({ addresses });
});

router.patch("/addresses/:id", authenticate, async (req: AuthRequest, res) => {
  const parsed = addressSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
  }
  const { id } = req.params;
  const addrId = Array.isArray(id) ? id[0] : id;
  const addr = await db.deliveryAddress.findFirst({
    where: { id: addrId, userId: req.user!.userId },
  });
  if (!addr) {
    return res.status(404).json({ error: "Address not found" });
  }
  const { isDefault, ...rest } = parsed.data;
  if (isDefault === true) {
    await db.deliveryAddress.updateMany({
      where: { userId: req.user!.userId },
      data: { isDefault: false },
    });
  }
  const updated = await db.deliveryAddress.update({
    where: { id: addrId },
    data: { ...rest, isDefault },
  });
  return res.json({ address: updated });
});

router.delete("/addresses/:id", authenticate, async (req: AuthRequest, res) => {
  const { id } = req.params;
  const addrId = Array.isArray(id) ? id[0] : id;
  const addr = await db.deliveryAddress.findFirst({
    where: { id: addrId, userId: req.user!.userId },
  });
  if (!addr) {
    return res.status(404).json({ error: "Address not found" });
  }
  await db.deliveryAddress.delete({ where: { id: addrId } });
  return res.json({ ok: true });
});

export default router;
