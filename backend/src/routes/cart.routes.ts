import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import { validateBody } from "../middleware/validate.middleware.js";
import {
  addToCart,
  clearCart,
  removeCartItem,
  updateCartItemQuantity,
  viewCart,
} from "../services/cart.service.js";
import {
  addToCartSchema,
  updateCartItemSchema,
} from "../validators/commerce.validators.js";

export const cartRouter = Router();

cartRouter.use(requireAuth);

cartRouter.get("/", async (req, res, next) => {
  try {
    const cart = await viewCart(req.user!.id);
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

cartRouter.post("/items", validateBody(addToCartSchema), async (req, res, next) => {
  try {
    const cart = await addToCart(req.user!.id, req.body.dishId, req.body.quantity);
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

cartRouter.patch(
  "/items/:dishId",
  validateBody(updateCartItemSchema),
  async (req, res, next) => {
    try {
      const cart = await updateCartItemQuantity(
        req.user!.id,
        req.params.dishId,
        req.body.quantity,
      );
      res.status(200).json({ cart });
    } catch (err) {
      next(err);
    }
  },
);

cartRouter.delete("/items/:dishId", async (req, res, next) => {
  try {
    const cart = await removeCartItem(req.user!.id, req.params.dishId);
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});

cartRouter.delete("/", async (req, res, next) => {
  try {
    const cart = await clearCart(req.user!.id);
    res.status(200).json({ cart });
  } catch (err) {
    next(err);
  }
});
