import { z } from "zod";
import { DIET_VALUES } from "../db/schema/users.js";

export const restaurantSearchQuerySchema = z.object({
  city: z.string().trim().min(1).optional(),
  cuisine: z.string().trim().min(1).optional(),
  q: z.string().trim().min(1).optional(),
  onlyOpen: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  priceBand: z.coerce.number().int().min(1).max(3).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const menuQuerySchema = z.object({
  diet: z.enum(DIET_VALUES).optional(),
  excludeAllergens: z
    .string()
    .transform((s) =>
      s
        .split(",")
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean),
    )
    .optional(),
  maxPrice: z.coerce.number().int().min(0).optional(),
  // Actual dataset includes spice_level = 0 (430 dishes), so allow 0..5.
  minSpice: z.coerce.number().int().min(0).max(5).optional(),
  maxSpice: z.coerce.number().int().min(0).max(5).optional(),
  q: z.string().trim().min(1).optional(),
});

export const addToCartSchema = z
  .object({
    dishId: z.string().trim().min(1, "dishId is required"),
    quantity: z.number().int().min(1, "Quantity must be at least 1").max(50, "Max 50 per item"),
  })
  .strict();

export const updateCartItemSchema = z
  .object({
    quantity: z.number().int().min(1, "Quantity must be at least 1").max(50, "Max 50 per item"),
  })
  .strict();

export const acknowledgeHighValueSchema = z
  .object({
    acknowledgedAmount: z.number().int().min(0),
    confirmed: z.literal(true, {
      errorMap: () => ({ message: "Explicit confirmation (confirmed: true) is required" }),
    }),
  })
  .strict();

export const placeOrderSchema = z
  .object({
    confirmationId: z.string().trim().min(1, "confirmationId is required"),
  })
  .strict();

export type RestaurantSearchQuery = z.infer<typeof restaurantSearchQuerySchema>;
export type MenuQuery = z.infer<typeof menuQuerySchema>;
export type AddToCartInput = z.infer<typeof addToCartSchema>;
export type UpdateCartItemInput = z.infer<typeof updateCartItemSchema>;
export type AcknowledgeHighValueInput = z.infer<typeof acknowledgeHighValueSchema>;
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
