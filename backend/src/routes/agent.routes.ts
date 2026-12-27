import { Router } from "express";
import { runGenieChat } from "../agent/agent.service.js";
import { extractBearerToken, requireAuth } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { unauthorized } from "../utils/errors.js";
import { agentChatRequestSchema } from "../validators/agent.validators.js";

export const agentRouter = Router();

agentRouter.use(requireAuth);

agentRouter.post(
  "/chat",
  validateBody(agentChatRequestSchema),
  async (req, res, next) => {
    try {
      const bearerToken = extractBearerToken(req.headers.authorization);
      if (!bearerToken) {
        next(unauthorized("MISSING_TOKEN", "Authorization Bearer token is required"));
        return;
      }

      const result = await runGenieChat({
        userId: req.user!.id,
        bearerToken,
        input: req.body,
      });

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);
