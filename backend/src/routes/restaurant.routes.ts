import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import { validateQuery } from "../middleware/validate.middleware.js";
import {
  getRestaurantById,
  getRestaurantMenu,
  searchRestaurants,
} from "../services/restaurant.service.js";
import {
  menuQuerySchema,
  restaurantSearchQuerySchema,
  type MenuQuery,
  type RestaurantSearchQuery,
} from "../validators/commerce.validators.js";

export const restaurantRouter = Router();

restaurantRouter.use(requireAuth);

restaurantRouter.get(
  "/",
  validateQuery(restaurantSearchQuerySchema),
  async (req, res, next) => {
    try {
      const result = await searchRestaurants(
        req.query as unknown as RestaurantSearchQuery,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

restaurantRouter.get("/:id", async (req, res, next) => {
  try {
    const restaurant = await getRestaurantById(req.params.id);
    res.status(200).json({ restaurant });
  } catch (err) {
    next(err);
  }
});

restaurantRouter.get(
  "/:id/menu",
  validateQuery(menuQuerySchema),
  async (req, res, next) => {
    try {
      const result = await getRestaurantMenu(
        req.params.id,
        req.query as unknown as MenuQuery,
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);
