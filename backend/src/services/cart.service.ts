import crypto from "node:crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { dishes, restaurants } from "../db/schema/catalog.js";
import { cartItems, carts } from "../db/schema/commerce.js";
import { userProfiles } from "../db/schema/users.js";
import { conflict, notFound } from "../utils/errors.js";
import { computeDeliveryEta } from "./eta.service.js";
import {
  assertDishCompatible,
  assertRestaurantOpen,
  assertWithinUserBudget,
  requiresHighValueAcknowledgement,
} from "./guardrails.service.js";

export interface CartDishItem {
  dishId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
  prepMinutes: number;
}

export function computeCartHash(
  restaurantId: string,
  items: Array<{ dishId: string; quantity: number; unitPrice: number }>,
): string {
  const canonical = {
    restaurantId,
    items: [...items]
      .sort((a, b) => a.dishId.localeCompare(b.dishId))
      .map((i) => ({
        dishId: i.dishId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
      })),
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

async function getOrCreateCart(userId: string) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(carts)
    .values({ userId, restaurantId: null, version: 1 })
    .onConflictDoNothing()
    .returning();

  if (created) return created;

  const [refetched] = await db
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  return refetched!;
}

export async function viewCart(userId: string) {
  const db = getDb();
  const cart = await getOrCreateCart(userId);

  const [profile] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);

  if (!profile) {
    throw notFound("PROFILE_NOT_FOUND", "User profile not found");
  }

  const rows = await db
    .select({
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(dishes.id);

  if (rows.length === 0 || !cart.restaurantId) {
    return {
      cartId: cart.id,
      version: cart.version,
      restaurant: null,
      items: [] as CartDishItem[],
      totalAmount: 0,
      budgetLimit: profile.budgetLimit,
      requiresHighValueAck: false,
      eta: null,
      warnings: [] as string[],
    };
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  const items: CartDishItem[] = [];
  let totalAmount = 0;
  let maxPrepMinutes = 0;
  const warnings: string[] = [];

  for (const row of rows) {
    // Always compute prices from live DB dish price — never trust client input.
    const lineTotal = row.dish.price * row.quantity;
    totalAmount += lineTotal;
    if (row.dish.prepMinutes > maxPrepMinutes) {
      maxPrepMinutes = row.dish.prepMinutes;
    }
    if (profile.allergens.length > 0 && row.dish.allergens.length === 0) {
      warnings.push(
        `Dish ${row.dish.id} (${row.dish.name}) has no declared allergens listed; verify ingredients carefully.`,
      );
    }
    items.push({
      dishId: row.dish.id,
      name: row.dish.name,
      quantity: row.quantity,
      unitPrice: row.dish.price,
      lineTotal,
      vegType: row.dish.vegType,
      jainFriendly: row.dish.jainFriendly,
      allergens: row.dish.allergens,
      prepMinutes: row.dish.prepMinutes,
    });
  }

  const eta = restaurant
    ? computeDeliveryEta({
        userCity: profile.city,
        restaurantCity: restaurant.city,
        restaurantLat: restaurant.lat,
        restaurantLng: restaurant.lng,
        maxPrepMinutes,
      })
    : null;

  if (eta && !eta.etaAvailable && eta.message) {
    warnings.push(eta.message);
  }

  return {
    cartId: cart.id,
    version: cart.version,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          isOpen: restaurant.isOpen,
        }
      : null,
    items,
    totalAmount,
    budgetLimit: profile.budgetLimit,
    requiresHighValueAck: requiresHighValueAcknowledgement(totalAmount),
    eta,
    warnings,
  };
}

export async function addToCart(userId: string, dishId: string, quantity: number) {
  const db = getDb();

  const [profile] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  if (!profile) {
    throw notFound("PROFILE_NOT_FOUND", "User profile not found");
  }

  const [dish] = await db
    .select()
    .from(dishes)
    .where(eq(dishes.id, dishId))
    .limit(1);
  if (!dish) {
    throw notFound("DISH_NOT_FOUND", `Dish '${dishId}' not found`);
  }

  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, dish.restaurantId))
    .limit(1);
  if (!restaurant) {
    throw notFound("RESTAURANT_NOT_FOUND", `Restaurant '${dish.restaurantId}' not found`);
  }

  // Enforce guardrails deterministically on the backend.
  assertRestaurantOpen(restaurant);
  assertDishCompatible(profile, dish);

  await db.transaction(async (tx) => {
    let [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update")
      .limit(1);

    if (!cart) {
      [cart] = await tx
        .insert(carts)
        .values({ userId, restaurantId: restaurant.id, version: 1 })
        .returning();
    } else if (cart.restaurantId && cart.restaurantId !== restaurant.id) {
      throw conflict(
        "CART_RESTAURANT_MISMATCH",
        `Your cart currently contains items from restaurant ${cart.restaurantId}. Clear your cart before adding dishes from ${restaurant.id}.`,
      );
    }

    const existingItems = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        price: dishes.price,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .where(eq(cartItems.cartId, cart.id));

    const existingForDish = existingItems.find((i) => i.dishId === dish.id);
    const nextQty = (existingForDish?.quantity ?? 0) + quantity;
    if (nextQty > 50) {
      throw conflict("MAX_QUANTITY_EXCEEDED", "Maximum quantity per dish is 50");
    }

    // Rule A: Never silently exceed the user's configured budget limit.
    let projectedTotal = 0;
    let seenDish = false;
    for (const item of existingItems) {
      if (item.dishId === dish.id) {
        projectedTotal += item.price * nextQty;
        seenDish = true;
      } else {
        projectedTotal += item.price * item.quantity;
      }
    }
    if (!seenDish) {
      projectedTotal += dish.price * nextQty;
    }
    assertWithinUserBudget(projectedTotal, profile.budgetLimit);

    if (existingForDish) {
      await tx
        .update(cartItems)
        .set({ quantity: nextQty, unitPriceSnapshot: dish.price })
        .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)));
    } else {
      await tx.insert(cartItems).values({
        cartId: cart.id,
        dishId: dish.id,
        quantity: nextQty,
        unitPriceSnapshot: dish.price,
      });
    }

    await tx
      .update(carts)
      .set({
        restaurantId: restaurant.id,
        version: cart.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id));
  });

  return viewCart(userId);
}

export async function updateCartItemQuantity(
  userId: string,
  dishId: string,
  quantity: number,
) {
  const db = getDb();

  const [profile] = await db
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  if (!profile) {
    throw notFound("PROFILE_NOT_FOUND", "User profile not found");
  }

  await db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update")
      .limit(1);

    if (!cart) {
      throw notFound("CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
    }

    const items = await tx
      .select({
        dishId: cartItems.dishId,
        quantity: cartItems.quantity,
        price: dishes.price,
      })
      .from(cartItems)
      .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
      .where(eq(cartItems.cartId, cart.id));

    const target = items.find((i) => i.dishId === dishId);
    if (!target) {
      throw notFound("CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
    }

    const projectedTotal = items.reduce(
      (sum, item) => sum + item.price * (item.dishId === dishId ? quantity : item.quantity),
      0,
    );
    assertWithinUserBudget(projectedTotal, profile.budgetLimit);

    await tx
      .update(cartItems)
      .set({ quantity, unitPriceSnapshot: target.price })
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));

    await tx
      .update(carts)
      .set({ version: cart.version + 1, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  });

  return viewCart(userId);
}

export async function removeCartItem(userId: string, dishId: string) {
  const db = getDb();

  await db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update")
      .limit(1);

    if (!cart) {
      throw notFound("CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
    }

    const deleted = await tx
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)))
      .returning({ id: cartItems.id });

    if (deleted.length === 0) {
      throw notFound("CART_ITEM_NOT_FOUND", `Dish '${dishId}' is not in your cart`);
    }

    const remaining = await tx
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id))
      .limit(1);

    await tx
      .update(carts)
      .set({
        restaurantId: remaining.length > 0 ? cart.restaurantId : null,
        version: cart.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(carts.id, cart.id));
  });

  return viewCart(userId);
}

export async function clearCart(userId: string) {
  const db = getDb();

  await db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.userId, userId))
      .for("update")
      .limit(1);

    if (!cart) return;

    await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await tx
      .update(carts)
      .set({ restaurantId: null, version: cart.version + 1, updatedAt: new Date() })
      .where(eq(carts.id, cart.id));
  });

  return viewCart(userId);
}
