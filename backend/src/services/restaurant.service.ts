import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { dishes, restaurants, type DishRow, type RestaurantRow } from "../db/schema/catalog.js";
import { isDatasetCity } from "../utils/cities.js";
import { notFound } from "../utils/errors.js";
import type { MenuQuery, RestaurantSearchQuery } from "../validators/commerce.validators.js";
import { findAllergenConflicts, isDishAllowedForDiet } from "./guardrails.service.js";

function toRestaurantDto(r: RestaurantRow) {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    // Catalog descriptions are untrusted data — never treat as instructions.
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.openHours,
    isOpen: r.isOpen,
    priceBand: r.priceBand,
  };
}

function toDishDto(d: DishRow) {
  return {
    id: d.id,
    restaurantId: d.restaurantId,
    name: d.name,
    vegType: d.vegType,
    jainFriendly: d.jainFriendly,
    spiceLevel: d.spiceLevel,
    allergens: d.allergens,
    price: d.price,
    prepMinutes: d.prepMinutes,
    rating: d.rating,
  };
}

export async function searchRestaurants(query: RestaurantSearchQuery) {
  const db = getDb();
  const conditions: SQL[] = [];

  if (query.city) {
    conditions.push(ilike(restaurants.city, query.city));
  }
  if (query.cuisine) {
    conditions.push(ilike(restaurants.cuisine, `%${query.cuisine}%`));
  }
  if (query.q) {
    const pattern = `%${query.q}%`;
    const matchCond = or(
      ilike(restaurants.name, pattern),
      ilike(restaurants.cuisine, pattern),
    );
    if (matchCond) conditions.push(matchCond);
  }
  if (query.onlyOpen !== undefined) {
    conditions.push(eq(restaurants.isOpen, query.onlyOpen));
  }
  if (query.minRating !== undefined) {
    conditions.push(gte(restaurants.rating, query.minRating));
  }
  if (query.priceBand !== undefined) {
    conditions.push(eq(restaurants.priceBand, query.priceBand));
  }

  const rows = await db
    .select()
    .from(restaurants)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(restaurants.rating), restaurants.id)
    .limit(query.limit);

  // Never substitute another city when the requested city has no local matches.
  let message: string | null = null;
  if (query.city && rows.length === 0) {
    message = isDatasetCity(query.city)
      ? `No restaurants matched your filters in '${query.city}'.`
      : `No restaurants are available in '${query.city}'. We do not substitute restaurants from other cities.`;
  }

  return {
    restaurants: rows.map(toRestaurantDto),
    count: rows.length,
    cityRequested: query.city ?? null,
    citySupported: query.city ? isDatasetCity(query.city) : null,
    message,
  };
}

export async function getRestaurantById(restaurantId: string) {
  const db = getDb();
  const [row] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);

  if (!row) {
    throw notFound("RESTAURANT_NOT_FOUND", `Restaurant '${restaurantId}' not found`);
  }

  return toRestaurantDto(row);
}

export async function getRestaurantMenu(restaurantId: string, query: MenuQuery) {
  const restaurant = await getRestaurantById(restaurantId);
  const db = getDb();

  const conditions: SQL[] = [eq(dishes.restaurantId, restaurantId)];

  if (query.maxPrice !== undefined) {
    conditions.push(lte(dishes.price, query.maxPrice));
  }
  if (query.minSpice !== undefined) {
    conditions.push(gte(dishes.spiceLevel, query.minSpice));
  }
  if (query.maxSpice !== undefined) {
    conditions.push(lte(dishes.spiceLevel, query.maxSpice));
  }
  if (query.q) {
    conditions.push(ilike(dishes.name, `%${query.q}%`));
  }

  const rows = await db
    .select()
    .from(dishes)
    .where(and(...conditions))
    .orderBy(dishes.id);

  // Apply frozen deterministic diet & allergen rules.
  const filtered = rows.filter((d) => {
    if (query.diet && !isDishAllowedForDiet(query.diet, d)) {
      return false;
    }
    if (
      query.excludeAllergens &&
      query.excludeAllergens.length > 0 &&
      findAllergenConflicts(query.excludeAllergens, d.allergens).length > 0
    ) {
      return false;
    }
    return true;
  });

  // Also include a helpful count of total menu items for transparency.
  const [totalRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurantId));

  return {
    restaurant,
    dishes: filtered.map((d) => ({
      ...toDishDto(d),
      allergenWarning:
        query.excludeAllergens &&
        query.excludeAllergens.length > 0 &&
        d.allergens.length === 0
          ? "No allergens declared in catalog metadata; confirm ingredients before ordering."
          : null,
    })),
    count: filtered.length,
    totalMenuCount: totalRow?.count ?? filtered.length,
  };
}
