import type { RequestHandler } from "express";
import type { ZodTypeAny } from "zod";
import { badRequest } from "../utils/errors.js";

export function validateBody(schema: ZodTypeAny): RequestHandler {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(
        badRequest("VALIDATION_ERROR", "Invalid request body", parsed.error.flatten()),
      );
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery(schema: ZodTypeAny): RequestHandler {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      next(
        badRequest("VALIDATION_ERROR", "Invalid query parameters", parsed.error.flatten()),
      );
      return;
    }
    req.query = parsed.data as typeof req.query;
    next();
  };
}
