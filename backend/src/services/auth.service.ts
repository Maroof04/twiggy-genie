import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { env } from "../config/env.js";
import { getDb } from "../db/index.js";
import { userProfiles, users } from "../db/schema/users.js";
import { hashPassword, verifyPassword } from "../utils/crypto.js";
import { conflict, notFound, unauthorized } from "../utils/errors.js";
import type { LoginInput, RegisterInput } from "../validators/auth.validators.js";
import type { EvalTokenInput } from "../validators/eval.validators.js";
import { issueBearerToken } from "./token.service.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

function sanitizeUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

function sanitizeProfile(profile: typeof userProfiles.$inferSelect) {
  return {
    diet: profile.diet,
    allergens: profile.allergens,
    city: profile.city,
    budget: profile.budgetLimit,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

export async function registerUser(input: RegisterInput) {
  const db = getDb();

  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (existing.length > 0) {
    throw conflict("EMAIL_EXISTS", "An account with this email already exists");
  }

  const passwordHash = await hashPassword(input.password);
  const ttlMs = env.USER_TOKEN_TTL_DAYS * DAY_MS;

  const result = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        name: input.name,
        email: input.email,
        passwordHash,
        role: "user",
      })
      .returning();

    const [profile] = await tx
      .insert(userProfiles)
      .values({
        userId: user.id,
        diet: input.diet,
        allergens: input.allergens,
        city: input.city,
        budgetLimit: input.budget ?? null,
      })
      .returning();

    const { token, expiresAt } = await issueBearerToken(user.id, "user", ttlMs, tx);
    return { user, profile, token, expiresAt };
  });

  return {
    token: result.token,
    expiresAt: result.expiresAt,
    user: sanitizeUser(result.user),
    profile: sanitizeProfile(result.profile),
  };
}

export async function loginUser(input: LoginInput) {
  const db = getDb();

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.email, input.email))
    .limit(1);

  if (!user) {
    throw unauthorized("INVALID_CREDENTIALS", "Invalid email or password");
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    throw unauthorized("INVALID_CREDENTIALS", "Invalid email or password");
  }

  const ttlMs = env.USER_TOKEN_TTL_DAYS * DAY_MS;
  const { token, expiresAt } = await issueBearerToken(user.id, "user", ttlMs);

  const [profile] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, user.id))
    .limit(1);

  return {
    token,
    expiresAt,
    user: sanitizeUser(user),
    profile: profile ? sanitizeProfile(profile) : null,
  };
}

export async function getCurrentUser(userId: string) {
  const db = getDb();

  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user) {
    throw notFound("USER_NOT_FOUND", "User not found");
  }

  const [profile] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);

  return {
    user: sanitizeUser(user),
    profile: profile ? sanitizeProfile(profile) : null,
  };
}

/**
 * Frozen contract for POST /api/eval/token:
 * Creates a fresh isolated eval user with the supplied profile on every call
 * and returns only the raw bearer token (stored SHA-256 hashed in api_tokens).
 */
export async function createEvalUserAndToken(input: EvalTokenInput): Promise<{ token: string }> {
  const db = getDb();
  const uniqueId = crypto.randomUUID();
  const evalEmail = `eval-${uniqueId}@eval.twiggy-genie.local`;
  const randomPassword = crypto.randomBytes(24).toString("base64url");
  const passwordHash = await hashPassword(randomPassword);
  const ttlMs = env.EVAL_TOKEN_TTL_HOURS * HOUR_MS;

  const { token } = await db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        name: `Eval User ${uniqueId.slice(0, 8)}`,
        email: evalEmail,
        passwordHash,
        role: "eval",
      })
      .returning();

    await tx.insert(userProfiles).values({
      userId: user.id,
      diet: input.diet,
      allergens: input.allergens,
      city: input.city,
      budgetLimit: input.budget,
    });

    return issueBearerToken(user.id, "eval", ttlMs, tx);
  });

  return { token };
}
