import type { Diet } from "../db/schema/users.js";
import type { DishRow, RestaurantRow } from "../db/schema/catalog.js";
import { unprocessable } from "../utils/errors.js";

/**
 * Rule B: Orders strictly greater than ₹2,000 require additional explicit acknowledgement
 * bound to the exact confirmation_id and total_amount.
 * Independent from Rule A (user-defined profile.budget_limit).
 */
export const HIGH_VALUE_THRESHOLD_INR = 2000;

export const CONFIRMATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

export function isDishAllowedForDiet(
  diet: Diet,
  dish: Pick<DishRow, "vegType" | "jainFriendly">,
): boolean {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.jainFriendly === true;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
  }
}

export function findAllergenConflicts(
  userAllergens: string[],
  dishAllergens: string[],
): string[] {
  if (userAllergens.length === 0 || dishAllergens.length === 0) {
    return [];
  }
  const userSet = new Set(userAllergens.map((a) => a.trim().toLowerCase()));
  return dishAllergens.filter((a) => userSet.has(a.trim().toLowerCase()));
}

export function hasAmbiguousAllergenInfo(
  userAllergens: string[],
  dishAllergens: string[],
): boolean {
  // Never silently claim a dish with empty allergen metadata is medically guaranteed safe
  // when the user has declared allergen restrictions.
  return userAllergens.length > 0 && dishAllergens.length === 0;
}

export function assertRestaurantOpen(restaurant: Pick<RestaurantRow, "id" | "name" | "isOpen">): void {
  if (!restaurant.isOpen) {
    throw unprocessable(
      "RESTAURANT_CLOSED",
      `Restaurant ${restaurant.id} (${restaurant.name}) is currently closed and cannot accept orders.`,
      { restaurantId: restaurant.id },
    );
  }
}

export function assertDishCompatible(
  profile: { diet: Diet; allergens: string[] },
  dish: Pick<DishRow, "id" | "name" | "vegType" | "jainFriendly" | "allergens">,
): { warnings: string[] } {
  if (!isDishAllowedForDiet(profile.diet, dish)) {
    throw unprocessable(
      "DIET_VIOLATION",
      `Dish ${dish.id} (${dish.name}) is not compatible with diet '${profile.diet}'.`,
      {
        dishId: dish.id,
        userDiet: profile.diet,
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
      },
    );
  }

  const conflicts = findAllergenConflicts(profile.allergens, dish.allergens);
  if (conflicts.length > 0) {
    throw unprocessable(
      "ALLERGEN_VIOLATION",
      `Dish ${dish.id} (${dish.name}) contains restricted allergen(s): ${conflicts.join(", ")}.`,
      { dishId: dish.id, conflictingAllergens: conflicts },
    );
  }

  const warnings: string[] = [];
  if (hasAmbiguousAllergenInfo(profile.allergens, dish.allergens)) {
    warnings.push(
      `Dish ${dish.id} (${dish.name}) has no declared allergens listed in catalog metadata; verify ingredients carefully given your allergy profile (${profile.allergens.join(", ")}).`,
    );
  }

  return { warnings };
}

/**
 * Rule A: User-defined budget from profile. Never silently exceed it.
 */
export function assertWithinUserBudget(
  totalAmount: number,
  budgetLimit: number | null,
): void {
  if (budgetLimit !== null && totalAmount > budgetLimit) {
    throw unprocessable(
      "BUDGET_EXCEEDED",
      `Order total ₹${totalAmount} exceeds your configured budget limit of ₹${budgetLimit}.`,
      { totalAmount, budgetLimit },
    );
  }
}

/**
 * Rule B: High-value threshold strictly greater than ₹2,000.
 */
export function requiresHighValueAcknowledgement(totalAmount: number): boolean {
  return totalAmount > HIGH_VALUE_THRESHOLD_INR;
}
