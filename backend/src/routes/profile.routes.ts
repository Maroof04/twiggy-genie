import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import { getUserProfile, updateUserProfile } from "../services/profile.service.js";
import { updateProfileSchema } from "../validators/profile.validators.js";

export const profileRouter = Router();

profileRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const profile = await getUserProfile(req.user!.id);
    res.status(200).json({ profile });
  } catch (err) {
    next(err);
  }
});

profileRouter.put("/", requireAuth, validateBody(updateProfileSchema), async (req, res, next) => {
  try {
    const profile = await updateUserProfile(req.user!.id, req.body);
    res.status(200).json({ profile });
  } catch (err) {
    next(err);
  }
});
