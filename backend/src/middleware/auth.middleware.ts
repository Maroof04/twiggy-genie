import type { RequestHandler } from "express";
import {
  verifyBearerToken,
  type AuthenticatedUser,
} from "../services/token.service.js";
import { unauthorized } from "../utils/errors.js";

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer" || !parts[1]) {
    return null;
  }
  return parts[1];
}

/**
 * Reusable Bearer-token authentication middleware.
 * Used by protected REST routes now and will be reused by /mcp in Phase 4.
 */
export const requireAuth: RequestHandler = async (req, _res, next) => {
  try {
    const rawToken = extractBearerToken(req.headers.authorization);
    if (!rawToken) {
      next(unauthorized("MISSING_TOKEN", "Authorization Bearer token is required"));
      return;
    }

    const user = await verifyBearerToken(rawToken);
    if (!user) {
      next(unauthorized("INVALID_TOKEN", "Token is invalid, expired, or revoked"));
      return;
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
};
