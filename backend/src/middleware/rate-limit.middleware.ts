import type { RequestHandler } from "express";
import { tooManyRequests } from "../utils/errors.js";

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Simple in-memory per-IP fixed-window rate limiter.
 * Configured generously for POST /api/eval/token so automated evaluation suites pass smoothly.
 */
export function createRateLimiter(options: {
  max: number;
  windowMs: number;
}): RequestHandler {
  const buckets = new Map<string, Bucket>();

  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader("X-RateLimit-Limit", String(options.max));
      res.setHeader("X-RateLimit-Remaining", String(options.max - 1));
      next();
      return;
    }

    existing.count += 1;
    res.setHeader("X-RateLimit-Limit", String(options.max));
    res.setHeader("X-RateLimit-Remaining", String(Math.max(0, options.max - existing.count)));

    if (existing.count > options.max) {
      next(tooManyRequests("RATE_LIMITED", "Rate limit exceeded. Please try again shortly."));
      return;
    }

    next();
  };
}
