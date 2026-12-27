import { describe, expect, it } from "vitest";
import { computeDeliveryEta } from "../src/services/eta.service.js";
import {
  assertDishCompatible,
  assertRestaurantOpen,
  assertWithinUserBudget,
  findAllergenConflicts,
  hasAmbiguousAllergenInfo,
  isDishAllowedForDiet,
  requiresHighValueAcknowledgement,
} from "../src/services/guardrails.service.js";
import {
  canTransition,
  computeSimulatedStatus,
  isCancellable,
} from "../src/services/order-simulator.service.js";

describe("Diet compatibility rules (frozen 4-diet matrix)", () => {
  const vegDish = { vegType: "veg" as const, jainFriendly: false };
  const jainDish = { vegType: "veg" as const, jainFriendly: true };
  const eggDish = { vegType: "egg" as const, jainFriendly: false };
  const meatDish = { vegType: "nonveg" as const, jainFriendly: false };

  it("enforces veg = veg only", () => {
    expect(isDishAllowedForDiet("veg", vegDish)).toBe(true);
    expect(isDishAllowedForDiet("veg", jainDish)).toBe(true);
    expect(isDishAllowedForDiet("veg", eggDish)).toBe(false);
    expect(isDishAllowedForDiet("veg", meatDish)).toBe(false);
  });

  it("enforces jain = jain_friendly only", () => {
    expect(isDishAllowedForDiet("jain", jainDish)).toBe(true);
    expect(isDishAllowedForDiet("jain", vegDish)).toBe(false);
    expect(isDishAllowedForDiet("jain", eggDish)).toBe(false);
    expect(isDishAllowedForDiet("jain", meatDish)).toBe(false);
  });

  it("enforces eggetarian = veg or egg, never meat", () => {
    expect(isDishAllowedForDiet("eggetarian", vegDish)).toBe(true);
    expect(isDishAllowedForDiet("eggetarian", jainDish)).toBe(true);
    expect(isDishAllowedForDiet("eggetarian", eggDish)).toBe(true);
    expect(isDishAllowedForDiet("eggetarian", meatDish)).toBe(false);
  });

  it("enforces nonveg = all types allowed", () => {
    expect(isDishAllowedForDiet("nonveg", vegDish)).toBe(true);
    expect(isDishAllowedForDiet("nonveg", eggDish)).toBe(true);
    expect(isDishAllowedForDiet("nonveg", meatDish)).toBe(true);
  });
});

describe("Allergen, budget, high-value & restaurant guardrails", () => {
  it("detects allergen conflicts case-insensitively and flags empty catalog allergens", () => {
    expect(findAllergenConflicts(["Peanut"], ["dairy", "peanut"])).toEqual(["peanut"]);
    expect(findAllergenConflicts(["peanut"], [])).toEqual([]);
    expect(hasAmbiguousAllergenInfo(["peanut"], [])).toBe(true);
    expect(hasAmbiguousAllergenInfo([], [])).toBe(false);

    const warnCheck = assertDishCompatible(
      { diet: "veg", allergens: ["peanut"] },
      { id: "D0001", name: "Mysore Masala Dosa", vegType: "veg", jainFriendly: false, allergens: [] },
    );
    expect(warnCheck.warnings.length).toBe(1);

    expect(() =>
      assertDishCompatible(
        { diet: "veg", allergens: ["dairy"] },
        { id: "D9999", name: "Paneer Dish", vegType: "veg", jainFriendly: false, allergens: ["dairy"] },
      ),
    ).toThrow(/restricted allergen/);
  });

  it("separates Rule A (user budget) and Rule B (> ₹2,000 high-value threshold)", () => {
    expect(() => assertWithinUserBudget(500, 500)).not.toThrow();
    expect(() => assertWithinUserBudget(501, 500)).toThrow(/exceeds your configured budget/);
    expect(() => assertWithinUserBudget(3000, null)).not.toThrow();

    expect(requiresHighValueAcknowledgement(2000)).toBe(false);
    expect(requiresHighValueAcknowledgement(2001)).toBe(true);
  });

  it("rejects closed restaurants", () => {
    expect(() =>
      assertRestaurantOpen({ id: "R013", name: "Spice Junction 13", isOpen: false }),
    ).toThrow(/closed/);
  });
});

describe("Deterministic ETA calculation", () => {
  it("computes ETA for supported dataset city matching restaurant city", () => {
    const eta = computeDeliveryEta({
      userCity: "Bengaluru",
      restaurantCity: "Bengaluru",
      restaurantLat: 13.04221,
      restaurantLng: 77.61355,
      maxPrepMinutes: 10,
    });
    expect(eta.etaAvailable).toBe(true);
    expect(eta.etaMinutes).toBeGreaterThan(10);
    expect(eta.message).toBeNull();
  });

  it("never fabricates ETA for unknown city like Jabalpur", () => {
    const eta = computeDeliveryEta({
      userCity: "Jabalpur",
      restaurantCity: "Bengaluru",
      restaurantLat: 13.04221,
      restaurantLng: 77.61355,
      maxPrepMinutes: 10,
    });
    expect(eta.etaAvailable).toBe(false);
    expect(eta.etaMinutes).toBeNull();
    expect(eta.message).toContain("Jabalpur");
  });
});

describe("Order lifecycle & cancellation simulator (no CONFIRMED state)", () => {
  it("allows only exact lifecycle transitions", () => {
    expect(canTransition("PLACED", "ACCEPTED")).toBe(true);
    expect(canTransition("ACCEPTED", "PREPARING")).toBe(true);
    expect(canTransition("PREPARING", "OUT_FOR_DELIVERY")).toBe(true);
    expect(canTransition("OUT_FOR_DELIVERY", "DELIVERED")).toBe(true);
    expect(canTransition("PLACED", "DELIVERED")).toBe(false);
    expect(canTransition("DELIVERED", "CANCELLED")).toBe(false);
    expect(canTransition("OUT_FOR_DELIVERY", "CANCELLED")).toBe(false);
    expect(canTransition("CANCELLED", "ACCEPTED")).toBe(false);
  });

  it("simulates status progression deterministically from placedAt", () => {
    const placedAt = new Date("2026-01-01T10:00:00.000Z");
    expect(computeSimulatedStatus("PLACED", placedAt, new Date("2026-01-01T10:00:05.000Z"))).toBe("PLACED");
    expect(computeSimulatedStatus("PLACED", placedAt, new Date("2026-01-01T10:00:20.000Z"))).toBe("ACCEPTED");
    expect(computeSimulatedStatus("PLACED", placedAt, new Date("2026-01-01T10:01:00.000Z"))).toBe("PREPARING");
    expect(computeSimulatedStatus("PLACED", placedAt, new Date("2026-01-01T10:02:00.000Z"))).toBe("OUT_FOR_DELIVERY");
    expect(computeSimulatedStatus("PLACED", placedAt, new Date("2026-01-01T10:05:00.000Z"))).toBe("DELIVERED");
    expect(computeSimulatedStatus("CANCELLED", placedAt, new Date("2026-01-01T10:05:00.000Z"))).toBe("CANCELLED");

    expect(isCancellable("PLACED")).toBe(true);
    expect(isCancellable("ACCEPTED")).toBe(true);
    expect(isCancellable("PREPARING")).toBe(true);
    expect(isCancellable("OUT_FOR_DELIVERY")).toBe(false);
    expect(isCancellable("DELIVERED")).toBe(false);
    expect(isCancellable("CANCELLED")).toBe(false);
  });
});
