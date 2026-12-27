import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import {
  acknowledgeHighValueOrder,
  cancelOrder,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../services/order.service.js";
import {
  acknowledgeHighValueSchema,
  placeOrderSchema,
} from "../validators/commerce.validators.js";

export const orderRouter = Router();

orderRouter.use(requireAuth);

orderRouter.post("/preview", async (req, res, next) => {
  try {
    const preview = await previewOrder(req.user!.id);
    res.status(200).json({ preview });
  } catch (err) {
    next(err);
  }
});

orderRouter.post(
  "/confirmations/:confirmationId/acknowledge",
  validateBody(acknowledgeHighValueSchema),
  async (req, res, next) => {
    try {
      const acknowledgement = await acknowledgeHighValueOrder(
        req.user!.id,
        req.params.confirmationId,
        req.body.acknowledgedAmount,
      );
      res.status(200).json({ acknowledgement });
    } catch (err) {
      next(err);
    }
  },
);

orderRouter.post("/", validateBody(placeOrderSchema), async (req, res, next) => {
  try {
    const result = await placeOrder(req.user!.id, req.body.confirmationId);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

orderRouter.get("/", async (req, res, next) => {
  try {
    const result = await listOrders(req.user!.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

orderRouter.get("/:id", async (req, res, next) => {
  try {
    const result = await trackOrder(req.user!.id, req.params.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

orderRouter.post("/:id/cancel", async (req, res, next) => {
  try {
    const result = await cancelOrder(req.user!.id, req.params.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
