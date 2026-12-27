import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required").optional(),
  USER_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),
  EVAL_TOKEN_TTL_HOURS: z.coerce.number().int().positive().default(2),
  EVAL_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  EVAL_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
  MCP_SERVER_URL: z.string().url().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
