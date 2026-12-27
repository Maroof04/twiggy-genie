import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { dishes, restaurants } from "../db/schema/catalog.js";
import {
  cartItems,
  carts,
  orderConfirmations,
  orderItems,
  orders,
} from "../db/schema/commerce.js";
import { userProfiles } from "../db/schema/users.js";
import { conflict, forbidden, gone, notFound, unprocessable } from "../utils/errors.js";
import { computeCartHash } from "./cart.service.js";
import { computeDeliveryEta } from "./eta.service.js";
import {
  CONFIRMATION_TTL_MS,
  assertDishCompatible,
  assertRestaurantOpen,
  assertWithinUserBudget,
  requiresHighValueAcknowledgement,
} from "./guardrails.service.js";
import { computeSimulatedStatus, isCancellable } from "./order-simulator.service.js";

function generateConfirmationId(): string {
  return `cnf_${crypto.randomBytes(24).toString("base64url")}`;
}

function generateOrderCode(): string {
  return `TW-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

async function loadAndValidateCartSnapshot(
  userId: string,
  tx: Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0] | ReturnType<typeof getDb>,
) {
  const [profile] = await tx
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  if (!profile) {
    throw notFound("PROFILE_NOT_FOUND", "User profile not found");
  }

  const [cart] = await tx
    .select()
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);
  if (!cart || !cart.restaurantId) {
    throw unprocessable("EMPTY_CART", "Your cart is empty");
  }

  const rows = await tx
    .select({
      quantity: cartItems.quantity,
      dish: dishes,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(dishes.id);

  if (rows.length === 0) {
    throw unprocessable("EMPTY_CART", "Your cart is empty");
  }

  const [restaurant] = await tx
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);
  if (!restaurant) {
    throw notFound("RESTAURANT_NOT_FOUND", `Restaurant '${cart.restaurantId}' not found`);
  }

  // Re-validate every single guardrail against live DB state.
  assertRestaurantOpen(restaurant);

  const warnings: string[] = [];
  let totalAmount = 0;
  let maxPrepMinutes = 0;

  const hashInputs: Array<{ dishId: string; quantity: number; unitPrice: number }> = [];
  for (const row of rows) {
    const check = assertDishCompatible(profile, row.dish);
    warnings.push(...check.warnings);
    totalAmount += row.dish.price * row.quantity;
    if (row.dish.prepMinutes > maxPrepMinutes) {
      maxPrepMinutes = row.dish.prepMinutes;
    }
    hashInputs.push({
      dishId: row.dish.id,
      quantity: row.quantity,
      unitPrice: row.dish.price,
    });
  }

  // Rule A: User-defined budget limit.
  assertWithinUserBudget(totalAmount, profile.budgetLimit);

  const eta = computeDeliveryEta({
    userCity: profile.city,
    restaurantCity: restaurant.city,
    restaurantLat: restaurant.lat,
    restaurantLng: restaurant.lng,
    maxPrepMinutes,
  });
  if (!eta.etaAvailable && eta.message) {
    warnings.push(eta.message);
  }

  const cartHash = computeCartHash(restaurant.id, hashInputs);
  const needsHighValueAck = requiresHighValueAcknowledgement(totalAmount);

  return {
    profile,
    cart,
    restaurant,
    rows,
    totalAmount,
    eta,
    cartHash,
    needsHighValueAck,
    warnings,
  };
}

export async function previewOrder(userId: string) {
  const db = getDb();

  const snapshot = await loadAndValidateCartSnapshot(userId, db);
  const confirmationId = generateConfirmationId();
  const expiresAt = new Date(Date.now() + CONFIRMATION_TTL_MS);

  await db.insert(orderConfirmations).values({
    confirmationId,
    userId,
    cartId: snapshot.cart.id,
    cartVersion: snapshot.cart.version,
    cartHash: snapshot.cartHash,
    restaurantId: snapshot.restaurant.id,
    totalAmount: snapshot.totalAmount,
    etaMinutes: snapshot.eta.etaMinutes,
    deliveryCity: snapshot.profile.city,
    requiresHighValueAck: snapshot.needsHighValueAck,
    highValueAckAt: null,
    highValueAckAmount: null,
    expiresAt,
    usedAt: null,
  });

  return {
    confirmationId,
    expiresAt,
    restaurant: {
      id: snapshot.restaurant.id,
      name: snapshot.restaurant.name,
      city: snapshot.restaurant.city,
    },
    deliveryCity: snapshot.profile.city,
    items: snapshot.rows.map((r) => ({
      dishId: r.dish.id,
      name: r.dish.name,
      quantity: r.quantity,
      unitPrice: r.dish.price,
      lineTotal: r.dish.price * r.quantity,
    })),
    totalAmount: snapshot.totalAmount,
    budgetLimit: snapshot.profile.budgetLimit,
    requiresHighValueAck: snapshot.needsHighValueAck,
    highValueAckMessage: snapshot.needsHighValueAck
      ? `This order totals ₹${snapshot.totalAmount}, which exceeds ₹2,000. Explicit acknowledgement bound to confirmation '${confirmationId}' and amount ₹${snapshot.totalAmount} is required before placing the order.`
      : null,
    eta: snapshot.eta,
    warnings: snapshot.warnings,
  };
}

export async function acknowledgeHighValueOrder(
  userId: string,
  confirmationId: string,
  acknowledgedAmount: number,
) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [conf] = await tx
      .select()
      .from(orderConfirmations)
      .where(eq(orderConfirmations.confirmationId, confirmationId))
      .for("update")
      .limit(1);

    if (!conf) {
      throw notFound("CONFIRMATION_NOT_FOUND", "Order confirmation not found");
    }
    if (conf.userId !== userId) {
      throw forbidden("CONFIRMATION_FORBIDDEN", "This confirmation does not belong to you");
    }
    if (conf.usedAt !== null) {
      throw conflict("CONFIRMATION_ALREADY_USED", "Order confirmation has already been used");
    }
    if (conf.expiresAt.getTime() <= Date.now()) {
      throw gone("CONFIRMATION_EXPIRED", "Order confirmation has expired");
    }
    if (!conf.requiresHighValueAck) {
      throw unprocessable(
        "HIGH_VALUE_ACK_NOT_REQUIRED",
        "This order does not exceed ₹2,000 and does not require high-value acknowledgement",
      );
    }
    if (acknowledgedAmount !== conf.totalAmount) {
      throw unprocessable(
        "ACKNOWLEDGED_AMOUNT_MISMATCH",
        `Acknowledged amount ₹${acknowledgedAmount} does not match order total ₹${conf.totalAmount}.`,
      );
    }

    // Verify cart has not changed since preview.
    const snapshot = await loadAndValidateCartSnapshot(userId, tx);
    if (
      snapshot.cart.version !== conf.cartVersion ||
      snapshot.cartHash !== conf.cartHash
    ) {
      throw conflict(
        "CART_MODIFIED",
        "Cart has changed since preview. Please preview the order again.",
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(orderConfirmations)
      .set({
        highValueAckAt: now,
        highValueAckAmount: conf.totalAmount,
      })
      .where(eq(orderConfirmations.id, conf.id))
      .returning();

    return {
      confirmationId: updated.confirmationId,
      acknowledgedAmount: updated.highValueAckAmount,
      highValueAckAt: updated.highValueAckAt,
    };
  });
}

export async function placeOrder(userId: string, confirmationId: string) {
  const db = getDb();

  return db.transaction(async (tx) => {
    // 1. Lock confirmation row exclusively so concurrent callers serialize.
    const [conf] = await tx
      .select()
      .from(orderConfirmations)
      .where(eq(orderConfirmations.confirmationId, confirmationId))
      .for("update")
      .limit(1);

    if (!conf) {
      throw notFound("CONFIRMATION_NOT_FOUND", "Order confirmation not found");
    }
    if (conf.userId !== userId) {
      throw forbidden("CONFIRMATION_FORBIDDEN", "This confirmation does not belong to you");
    }
    if (conf.usedAt !== null) {
      throw conflict("CONFIRMATION_ALREADY_USED", "Order confirmation has already been used");
    }
    if (conf.expiresAt.getTime() <= Date.now()) {
      throw gone("CONFIRMATION_EXPIRED", "Order confirmation has expired");
    }

    // 2. Lock user's cart row.
    const [lockedCart] = await tx
      .select()
      .from(carts)
      .where(and(eq(carts.id, conf.cartId), eq(carts.userId, userId)))
      .for("update")
      .limit(1);

    if (!lockedCart) {
      throw conflict("CART_MODIFIED", "Cart is no longer available. Please preview again.");
    }

    // 3. Re-validate live restaurant, diet, allergens, budget, and cart integrity.
    const snapshot = await loadAndValidateCartSnapshot(userId, tx);

    if (
      snapshot.cart.version !== conf.cartVersion ||
      snapshot.cartHash !== conf.cartHash ||
      snapshot.totalAmount !== conf.totalAmount
    ) {
      throw conflict(
        "CART_MODIFIED",
        "Cart contents or total changed after preview. Please preview the order again.",
      );
    }

    // 4. Rule B: High-value (> ₹2,000) orders require explicit acknowledgement bound
    //    to this exact confirmation ID and exact order total.
    if (conf.requiresHighValueAck) {
      if (
        conf.highValueAckAt === null ||
        conf.highValueAckAmount !== conf.totalAmount
      ) {
        throw unprocessable(
          "HIGH_VALUE_ACK_REQUIRED",
          `Order total ₹${conf.totalAmount} exceeds ₹2,000 and requires explicit acknowledgement bound to confirmation '${conf.confirmationId}' before placement.`,
          { confirmationId: conf.confirmationId, totalAmount: conf.totalAmount },
        );
      }
    }

    // 5. Consume confirmation (single-use guarantee).
    const now = new Date();
    await tx
      .update(orderConfirmations)
      .set({ usedAt: now })
      .where(eq(orderConfirmations.id, conf.id));

    // 6. Insert order (orders.confirmation_ref UNIQUE provides DB-level duplicate protection).
    const [order] = await tx
      .insert(orders)
      .values({
        orderCode: generateOrderCode(),
        userId,
        restaurantId: snapshot.restaurant.id,
        confirmationRef: conf.id,
        status: "PLACED",
        totalAmount: snapshot.totalAmount,
        etaMinutes: snapshot.eta.etaMinutes,
        deliveryCity: snapshot.profile.city,
        placedAt: now,
        statusUpdatedAt: now,
      })
      .returning();

    // 7. Snapshot order items immutably.
    const insertedItems = await tx
      .insert(orderItems)
      .values(
        snapshot.rows.map((r) => ({
          orderId: order.id,
          dishId: r.dish.id,
          dishNameSnapshot: r.dish.name,
          unitPriceSnapshot: r.dish.price,
          quantity: r.quantity,
        })),
      )
      .returning();

    // 8. Clear cart and bump version.
    await tx.delete(cartItems).where(eq(cartItems.cartId, lockedCart.id));
    await tx
      .update(carts)
      .set({
        restaurantId: null,
        version: lockedCart.version + 1,
        updatedAt: now,
      })
      .where(eq(carts.id, lockedCart.id));

    return {
      order: {
        id: order.id,
        orderCode: order.orderCode,
        restaurantId: order.restaurantId,
        restaurantName: snapshot.restaurant.name,
        status: order.status,
        totalAmount: order.totalAmount,
        etaMinutes: order.etaMinutes,
        deliveryCity: order.deliveryCity,
        placedAt: order.placedAt,
        items: insertedItems.map((i) => ({
          dishId: i.dishId,
          name: i.dishNameSnapshot,
          quantity: i.quantity,
          unitPrice: i.unitPriceSnapshot,
          lineTotal: i.unitPriceSnapshot * i.quantity,
        })),
      },
    };
  });
}

export async function listOrders(userId: string) {
  const db = getDb();
  const rows = await db
    .select({
      order: orders,
      restaurantName: restaurants.name,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(eq(orders.userId, userId))
    .orderBy(desc(orders.placedAt));

  return {
    orders: rows.map(({ order, restaurantName }) => {
      const currentStatus = computeSimulatedStatus(order.status, order.placedAt);
      return {
        id: order.id,
        orderCode: order.orderCode,
        restaurantId: order.restaurantId,
        restaurantName,
        status: currentStatus,
        totalAmount: order.totalAmount,
        etaMinutes: order.etaMinutes,
        deliveryCity: order.deliveryCity,
        placedAt: order.placedAt,
        cancelledAt: order.cancelledAt,
        cancellable: isCancellable(currentStatus),
      };
    }),
  };
}

export async function trackOrder(userId: string, orderId: string) {
  const db = getDb();
  const [row] = await db
    .select({
      order: orders,
      restaurantName: restaurants.name,
    })
    .from(orders)
    .innerJoin(restaurants, eq(orders.restaurantId, restaurants.id))
    .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
    .limit(1);

  if (!row) {
    throw notFound("ORDER_NOT_FOUND", "Order not found");
  }

  const items = await db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, row.order.id));

  const currentStatus = computeSimulatedStatus(row.order.status, row.order.placedAt);

  return {
    order: {
      id: row.order.id,
      orderCode: row.order.orderCode,
      restaurantId: row.order.restaurantId,
      restaurantName: row.restaurantName,
      status: currentStatus,
      totalAmount: row.order.totalAmount,
      etaMinutes: row.order.etaMinutes,
      deliveryCity: row.order.deliveryCity,
      placedAt: row.order.placedAt,
      cancelledAt: row.order.cancelledAt,
      cancellable: isCancellable(currentStatus),
      items: items.map((i) => ({
        dishId: i.dishId,
        name: i.dishNameSnapshot,
        quantity: i.quantity,
        unitPrice: i.unitPriceSnapshot,
        lineTotal: i.unitPriceSnapshot * i.quantity,
      })),
    },
  };
}

export async function cancelOrder(userId: string, orderId: string) {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, userId)))
      .for("update")
      .limit(1);

    if (!order) {
      throw notFound("ORDER_NOT_FOUND", "Order not found");
    }

    if (order.status === "CANCELLED") {
      throw conflict("ORDER_ALREADY_CANCELLED", "Order is already cancelled");
    }

    const currentStatus = computeSimulatedStatus(order.status, order.placedAt);
    if (!isCancellable(currentStatus)) {
      throw conflict(
        "ORDER_NOT_CANCELLABLE",
        `Order cannot be cancelled once it is in '${currentStatus}' status.`,
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(orders)
      .set({
        status: "CANCELLED",
        statusUpdatedAt: now,
        cancelledAt: now,
      })
      .where(eq(orders.id, order.id))
      .returning();

    return {
      order: {
        id: updated.id,
        orderCode: updated.orderCode,
        status: updated.status,
        cancelledAt: updated.cancelledAt,
      },
    };
  });
}
