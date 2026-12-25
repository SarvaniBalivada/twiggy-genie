import { Request, Response, NextFunction } from "express";
import { verifyToken } from "../config/jwt";
import { loadEnv } from "../config/env";
import { db } from "../config/db";

export interface AuthRequest extends Request {
  user?: { userId: string; email: string; role: string };
}

function getEnv() {
  return loadEnv();
}

export function authenticate(req: AuthRequest, res: Response, next: NextFunction) {
  const env = getEnv();
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid Authorization header. Use: Bearer <token>" });
  }
  const token = header.slice(7);
  try {
    const payload = verifyToken(token, env.JWT_SECRET);
    req.user = { userId: payload.userId, email: payload.email, role: payload.role };
    next();
  } catch (err) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

export async function requireUserId(req: AuthRequest): Promise<string> {
  if (!req.user) {
    throw new Error("Unauthenticated");
  }
  return req.user.userId;
}

export async function getCurrentUser(req: AuthRequest) {
  const userId = await requireUserId(req);
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, username: true, role: true, createdAt: true },
  });
  if (!user) {
    throw new Error("User not found");
  }
  return user;
}
