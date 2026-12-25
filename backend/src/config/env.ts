import { z } from "zod";

export const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(1),
  JWT_EXPIRES_IN: z.string().default("7d"),
  PORT: z.string().transform((v) => parseInt(v, 10) || 4000).default("4000"),
  BCRYPT_SALT_ROUNDS: z
    .string()
    .transform((v) => parseInt(v, 10) || 10)
    .default("10"),
  COMMERCE_API_URL: z.string().url().default("http://localhost:4000"),
  LLM_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  LLM_BASE_URL: z.string().url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  LLM_MODEL: z.string().default("gemini-2.0-flash"),
  ETA_TRAVEL_SPEED_KMH: z
    .string()
    .transform((v) => parseFloat(v) || 20)
    .default("20"),
  ORDER_STAGE_DELAY_MS: z
    .string()
    .transform((v) => parseInt(v, 10) || 6000)
    .default("6000"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  return envSchema.parse(process.env);
}
