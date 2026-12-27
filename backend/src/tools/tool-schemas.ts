import { z } from "zod";
import { DIET_VALUES } from "../db/schema/users.js";

/**
 * Shared Zod input schemas for all 8 required Twiggy Genie MCP tools.
 * Reused across MCP (/mcp) and (later in Phase 5) the Genie AI agent.
 *
 * SECURITY: NO schema accepts `userId` or `price` — identity always comes
 * from the verified Bearer token, and prices always come from PostgreSQL.
 */

export const searchRestaurantsShape = {
  city: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("City to search in. Defaults to the authenticated user's profile city."),
  cuisine: z.string().trim().min(1).optional().describe("Cuisine filter (partial match)."),
  q: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Search query matching restaurant name or cuisine."),
  onlyOpen: z
    .boolean()
    .optional()
    .describe("If true, return only currently open restaurants."),
  minRating: z.number().min(0).max(5).optional().describe("Minimum rating (0 to 5)."),
  priceBand: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe("Price band tier (1 = budget, 2 = mid, 3 = premium)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe("Max restaurants to return (default 20, max 100)."),
};

export const getMenuShape = {
  restaurantId: z
    .string()
    .trim()
    .min(1)
    .describe("Exact restaurant ID, e.g. 'R001'."),
  diet: z
    .enum(DIET_VALUES)
    .optional()
    .describe("Optional diet filter (veg, jain, eggetarian, nonveg)."),
  excludeAllergens: z
    .array(z.string().trim().min(1))
    .optional()
    .describe("Allergens to exclude from menu results."),
  maxPrice: z.number().int().min(0).optional().describe("Maximum dish price in INR."),
  minSpice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Minimum spice level (0 to 5)."),
  maxSpice: z
    .number()
    .int()
    .min(0)
    .max(5)
    .optional()
    .describe("Maximum spice level (0 to 5)."),
  q: z.string().trim().min(1).optional().describe("Dish name search query."),
};

export const addToCartShape = {
  dishId: z.string().trim().min(1).describe("Exact dish ID, e.g. 'D0001'."),
  quantity: z
    .number()
    .int()
    .min(1)
    .max(50)
    .describe("Quantity to add (integer 1 to 50)."),
};

export const viewCartShape = {};

export const previewOrderShape = {};

export const placeOrderShape = {
  confirmationId: z
    .string()
    .trim()
    .min(1)
    .describe("Expiring single-use confirmation ID returned by preview_order."),
};

export const trackOrderShape = {
  orderId: z
    .string()
    .trim()
    .min(1)
    .describe("Order UUID returned by place_order."),
};

export const cancelOrderShape = {
  orderId: z
    .string()
    .trim()
    .min(1)
    .describe("Order UUID to cancel (allowed only in PLACED, ACCEPTED, or PREPARING)."),
};

export const toolSchemas = {
  search_restaurants: z.object(searchRestaurantsShape).strict(),
  get_menu: z.object(getMenuShape).strict(),
  add_to_cart: z.object(addToCartShape).strict(),
  view_cart: z.object(viewCartShape).strict(),
  preview_order: z.object(previewOrderShape).strict(),
  place_order: z.object(placeOrderShape).strict(),
  track_order: z.object(trackOrderShape).strict(),
  cancel_order: z.object(cancelOrderShape).strict(),
} as const;

export type ToolName = keyof typeof toolSchemas;
