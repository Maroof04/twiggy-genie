import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { userProfiles } from "../db/schema/users.js";
import { notFound } from "../utils/errors.js";
import type { UpdateProfileInput } from "../validators/profile.validators.js";

function toProfileDto(profile: typeof userProfiles.$inferSelect) {
  return {
    diet: profile.diet,
    allergens: profile.allergens,
    city: profile.city,
    budget: profile.budgetLimit,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

export async function getUserProfile(userId: string) {
  const db = getDb();
  const [profile] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);

  if (!profile) {
    throw notFound("PROFILE_NOT_FOUND", "User profile not found");
  }

  return toProfileDto(profile);
}

export async function updateUserProfile(userId: string, input: UpdateProfileInput) {
  const db = getDb();

  const updateValues: Partial<typeof userProfiles.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (input.diet !== undefined) updateValues.diet = input.diet;
  if (input.allergens !== undefined) updateValues.allergens = input.allergens;
  if (input.city !== undefined) updateValues.city = input.city;
  if (input.budget !== undefined) updateValues.budgetLimit = input.budget;

  const [updated] = await db
    .update(userProfiles)
    .set(updateValues)
    .where(eq(userProfiles.userId, userId))
    .returning();

  if (!updated) {
    throw notFound("PROFILE_NOT_FOUND", "User profile not found");
  }

  return toProfileDto(updated);
}
