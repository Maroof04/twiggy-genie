import { Router } from "express";
import { env } from "../config/env.js";
import { createRateLimiter } from "../middleware/rate-limit.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { createEvalUserAndToken } from "../services/auth.service.js";
import { evalTokenSchema } from "../validators/eval.validators.js";

export const evalRouter = Router();

const evalRateLimiter = createRateLimiter({
  max: env.EVAL_RATE_LIMIT_MAX,
  windowMs: env.EVAL_RATE_LIMIT_WINDOW_MS,
});

// Frozen contract: POST /api/eval/token -> { token }
// No extra auth header or secret required.
evalRouter.post("/token", evalRateLimiter, validateBody(evalTokenSchema), async (req, res, next) => {
  try {
    const result = await createEvalUserAndToken(req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
