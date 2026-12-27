import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { apiTokens, type TokenType } from "../db/schema/tokens.js";
import { users, type UserRole } from "../db/schema/users.js";
import { generateBearerToken, hashToken } from "../utils/crypto.js";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  tokenType: TokenType;
  tokenId: string;
}

export async function issueBearerToken(
  userId: string,
  tokenType: TokenType,
  ttlMs: number,
  executor?: Pick<ReturnType<typeof getDb>, "insert">,
): Promise<{ token: string; expiresAt: Date }> {
  const rawToken = generateBearerToken(tokenType === "eval" ? "twg_eval" : "twg");
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + ttlMs);

  const db = executor ?? getDb();
  await db.insert(apiTokens).values({
    userId,
    tokenHash,
    tokenType,
    expiresAt,
  });

  return { token: rawToken, expiresAt };
}

export async function verifyBearerToken(rawToken: string): Promise<AuthenticatedUser | null> {
  if (!rawToken || rawToken.length < 16) {
    return null;
  }

  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const db = getDb();

  const rows = await db
    .select({
      tokenId: apiTokens.id,
      tokenType: apiTokens.tokenType,
      userId: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
    })
    .from(apiTokens)
    .innerJoin(users, eq(apiTokens.userId, users.id))
    .where(
      and(
        eq(apiTokens.tokenHash, tokenHash),
        isNull(apiTokens.revokedAt),
        gt(apiTokens.expiresAt, now),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) {
    return null;
  }

  return {
    id: match.userId,
    email: match.email,
    name: match.name,
    role: match.role,
    tokenType: match.tokenType,
    tokenId: match.tokenId,
  };
}
