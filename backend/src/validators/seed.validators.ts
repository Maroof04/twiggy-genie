import { z } from "zod";
import { VEG_TYPE_VALUES } from "../db/schema/catalog.js";

export const restaurantSeedSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  city: z.string().trim().min(1),
  cuisine: z.string().trim().min(1),
  description: z.string(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().trim().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(3),
});

export const dishSeedSchema = z.object({
  id: z.string().trim().min(1),
  restaurant_id: z.string().trim().min(1),
  name: z.string().trim().min(1),
  veg_type: z.enum(VEG_TYPE_VALUES),
  jain_friendly: z.boolean(),
  // Actual dataset includes spice_level = 0 (430 dishes), so allow 0..5.
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().min(0),
  prep_minutes: z.number().int().min(0),
  rating: z.number().finite().min(0).max(5),
});

export type RestaurantSeedRecord = z.infer<typeof restaurantSeedSchema>;
export type DishSeedRecord = z.infer<typeof dishSeedSchema>;
