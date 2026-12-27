import { z } from "zod";
import { DIET_VALUES } from "../db/schema/users.js";

// Frozen contract for POST /api/eval/token
// Accepts any non-empty city string (including cities not in the dataset, e.g. "Jabalpur").
// Never accepts userId — strict() rejects unknown fields.
export const evalTokenSchema = z
  .object({
    diet: z.enum(DIET_VALUES),
    allergens: z.array(z.string().trim().min(1)).default([]),
    city: z.string().trim().min(1, "City is required").max(120),
    budget: z.number().int().min(0, "Budget must be non-negative"),
  })
  .strict();

export type EvalTokenInput = z.infer<typeof evalTokenSchema>;
