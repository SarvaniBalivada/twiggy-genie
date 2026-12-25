import jwt, { JwtPayload, Secret, SignOptions, VerifyOptions } from "jsonwebtoken";

export interface TokenPayload {
  userId: string;
  email: string;
  role: string;
}

export function signToken(
  payload: TokenPayload,
  secret: Secret,
  options: SignOptions = {}
): string {
  return jwt.sign(payload, secret, {
    expiresIn: "7d",
    ...options,
  });
}

export function verifyToken(
  token: string,
  secret: Secret,
  options: VerifyOptions = {}
): TokenPayload {
  const decoded = jwt.verify(token, secret, options) as string | JwtPayload;
  if (typeof decoded === "string") {
    throw new Error("Invalid token payload");
  }
  return decoded as TokenPayload;
}
