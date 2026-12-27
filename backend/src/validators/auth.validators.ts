import { z } from "zod";
import { DIET_VALUES } from "../db/schema/users.js";

export const registerSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    email: z.string().trim().toLowerCase().email("Valid email is required").max(255),
    password: z.string().min(8, "Password must be at least 8 characters").max(128),
    diet: z.enum(DIET_VALUES).default("veg"),
    allergens: z.array(z.string().trim().min(1)).default([]),
    city: z.string().trim().min(1, "City is required").max(120).default("Bengaluru"),
    budget: z.number().int().min(0, "Budget must be non-negative").nullable().optional(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Valid email is required"),
    password: z.string().min(1, "Password is required"),
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
