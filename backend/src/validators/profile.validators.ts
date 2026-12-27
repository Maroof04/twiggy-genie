import { z } from "zod";
import { DIET_VALUES } from "../db/schema/users.js";

export const updateProfileSchema = z
  .object({
    diet: z.enum(DIET_VALUES).optional(),
    allergens: z.array(z.string().trim().min(1)).optional(),
    city: z.string().trim().min(1, "City cannot be empty").max(120).optional(),
    budget: z.number().int().min(0, "Budget must be non-negative").nullable().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one profile field must be provided",
  });

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
