import jwt, { JwtPayload } from "jsonwebtoken";

export interface MCPUser {
  userId: string;
  email: string;
  role: string;
}

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim() === "") {
    throw new Error("JWT_SECRET is required for the MCP server. Set it in the environment (must match the backend).");
  }
  return secret;
}

export function authenticateMCP(authHeader: string | undefined): MCPUser | null {
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return null;
  }
  const token = authHeader.slice(7);
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as string | JwtPayload;
    if (typeof decoded === "string") return null;
    return {
      userId: decoded.userId as string,
      email: decoded.email as string,
      role: decoded.role as string,
    };
  } catch {
    return null;
  }
}
