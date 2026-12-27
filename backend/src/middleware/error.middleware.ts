import type { ErrorRequestHandler, RequestHandler } from "express";
import { AppError } from "../utils/errors.js";
import { logger } from "../utils/logger.js";

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: {
      code: "ROUTE_NOT_FOUND",
      message: `Route ${req.method} ${req.path} not found`,
    },
  });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    });
    return;
  }

  // Handle malformed JSON bodies from express.json()
  if (
    err instanceof SyntaxError &&
    "status" in err &&
    (err as { status?: number }).status === 400
  ) {
    res.status(400).json({
      error: {
        code: "INVALID_JSON",
        message: "Malformed JSON in request body",
      },
    });
    return;
  }

  // Handle Postgres unique violation defensively (e.g. concurrent duplicate email)
  if (typeof err === "object" && err !== null && "code" in err) {
    const pgCode = (err as { code?: string }).code;
    if (pgCode === "23505") {
      res.status(409).json({
        error: {
          code: "CONFLICT",
          message: "Resource already exists",
        },
      });
      return;
    }
  }

  // Never log Authorization headers or secrets
  logger.error("Unhandled error", {
    method: req.method,
    path: req.path,
    error: err instanceof Error ? err.message : String(err),
  });

  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected internal error occurred",
    },
  });
};
