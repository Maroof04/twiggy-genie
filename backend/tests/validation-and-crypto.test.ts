import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  generateBearerToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from "../src/utils/crypto.js";
import { extractBearerToken } from "../src/middleware/auth.middleware.js";
import { evalTokenSchema } from "../src/validators/eval.validators.js";
import { loginSchema, registerSchema } from "../src/validators/auth.validators.js";
import { updateProfileSchema } from "../src/validators/profile.validators.js";
import {
  dishSeedSchema,
  restaurantSeedSchema,
} from "../src/validators/seed.validators.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const datasetDir = path.resolve(here, "../../data/extracted/twiggy_genie_v1");

describe("Crypto utilities", () => {
  it("hashes and verifies passwords with bcrypt", async () => {
    const plain = "StrongPass123!";
    const hashed = await hashPassword(plain);
    expect(hashed).not.toBe(plain);
    expect(hashed.startsWith("$2")).toBe(true);
    expect(await verifyPassword(plain, hashed)).toBe(true);
    expect(await verifyPassword("WrongPassword", hashed)).toBe(false);
  });

  it("generates unique cryptographically random bearer tokens and deterministic SHA-256 hashes", () => {
    const t1 = generateBearerToken("twg_eval");
    const t2 = generateBearerToken("twg_eval");
    expect(t1).not.toBe(t2);
    expect(t1.startsWith("twg_eval_")).toBe(true);
    const h1 = hashToken(t1);
    expect(h1).not.toBe(t1);
    expect(h1).toHaveLength(64);
    expect(hashToken(t1)).toBe(h1);
  });

  it("extracts Bearer tokens strictly", () => {
    expect(extractBearerToken("Bearer abc123")).toBe("abc123");
    expect(extractBearerToken("bearer abc123")).toBe("abc123");
    expect(extractBearerToken("Basic abc123")).toBeNull();
    expect(extractBearerToken("Bearer")).toBeNull();
    expect(extractBearerToken(undefined)).toBeNull();
  });
});

describe("Auth & Profile Zod validators", () => {
  it("validates register payloads and normalizes email", () => {
    const res = registerSchema.safeParse({
      name: "Test User",
      email: "  USER@Example.com ",
      password: "password123",
      diet: "eggetarian",
      allergens: ["peanut"],
      city: "Jabalpur",
      budget: 500,
    });
    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.data.email).toBe("user@example.com");
      expect(res.data.diet).toBe("eggetarian");
    }
  });

  it("rejects short password or unknown fields on register", () => {
    expect(
      registerSchema.safeParse({
        name: "A",
        email: "a@b.com",
        password: "short",
      }).success,
    ).toBe(false);

    expect(
      registerSchema.safeParse({
        name: "A",
        email: "a@b.com",
        password: "password123",
        userId: "spoofed-id",
      }).success,
    ).toBe(false);
  });

  it("validates login and rejects empty profile updates", () => {
    expect(loginSchema.safeParse({ email: "a@b.com", password: "secret" }).success).toBe(true);
    expect(updateProfileSchema.safeParse({}).success).toBe(false);
    expect(updateProfileSchema.safeParse({ city: "Jabalpur" }).success).toBe(true);
  });
});

describe("Eval token Zod validator (frozen contract)", () => {
  it.each(["veg", "jain", "eggetarian", "nonveg"] as const)(
    "accepts diet=%s and unknown city Jabalpur",
    (diet) => {
      const res = evalTokenSchema.safeParse({
        diet,
        allergens: [],
        city: "Jabalpur",
        budget: 500,
      });
      expect(res.success).toBe(true);
    },
  );

  it("rejects missing required fields, invalid diet, negative budget, and userId", () => {
    expect(evalTokenSchema.safeParse({ diet: "veg" }).success).toBe(false);
    expect(
      evalTokenSchema.safeParse({
        diet: "vegan",
        allergens: [],
        city: "Jabalpur",
        budget: 500,
      }).success,
    ).toBe(false);
    expect(
      evalTokenSchema.safeParse({
        diet: "veg",
        allergens: [],
        city: "Jabalpur",
        budget: -10,
      }).success,
    ).toBe(false);
    expect(
      evalTokenSchema.safeParse({
        diet: "veg",
        allergens: [],
        city: "Jabalpur",
        budget: 500,
        userId: "attacker-id",
      }).success,
    ).toBe(false);
  });
});

describe("Extracted dataset schema validation (JSON source)", () => {
  it("validates all 120 restaurants and preserves R001", () => {
    const raw: unknown[] = JSON.parse(
      fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
    );
    expect(raw).toHaveLength(120);
    const parsed = raw.map((r) => restaurantSeedSchema.parse(r));
    const r001 = parsed.find((r) => r.id === "R001");
    expect(r001?.name).toBe("Chaat Hub 1");
  });

  it("validates all 3,000 dishes including spice_level=0 and preserves D0001", () => {
    const raw: unknown[] = JSON.parse(
      fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
    );
    expect(raw).toHaveLength(3000);
    const parsed = raw.map((d) => dishSeedSchema.parse(d));
    const d0001 = parsed.find((d) => d.id === "D0001");
    expect(d0001?.name).toBe("Mysore Masala Dosa");
    expect(d0001?.restaurant_id).toBe("R001");
    expect(parsed.filter((d) => d.spice_level === 0).length).toBeGreaterThan(0);
  });
});
