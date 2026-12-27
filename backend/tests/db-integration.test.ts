import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { closeDatabase, getDb } from "../src/db/index.js";
import { dishes, restaurants } from "../src/db/schema/catalog.js";
import { apiTokens } from "../src/db/schema/tokens.js";
import { users } from "../src/db/schema/users.js";
import { runSeed } from "../src/db/seed/seed.js";
import { hashToken } from "../src/utils/crypto.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDb ? describe : describe.skip;

describeIfDb("PostgreSQL integration tests (requires DATABASE_URL)", () => {
  const app = createApp();
  const createdUserEmails: string[] = [];

  beforeAll(async () => {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
  });

  afterAll(async () => {
    if (createdUserEmails.length > 0) {
      const db = getDb();
      for (const email of createdUserEmails) {
        await db.delete(users).where(eq(users.email, email));
      }
    }
    await closeDatabase();
  });

  it("seeds 120 restaurants & 3,000 dishes idempotently and preserves R001/D0001", async () => {
    const first = await runSeed();
    expect(first.restaurants.totalInDb).toBe(120);
    expect(first.dishes.totalInDb).toBe(3000);
    expect(first.restaurants.failed).toBe(0);
    expect(first.dishes.failed).toBe(0);

    // Second run must be idempotent: zero new imports, zero updates, all skipped
    const second = await runSeed();
    expect(second.restaurants.imported).toBe(0);
    expect(second.restaurants.updated).toBe(0);
    expect(second.restaurants.skipped).toBe(120);
    expect(second.dishes.imported).toBe(0);
    expect(second.dishes.updated).toBe(0);
    expect(second.dishes.skipped).toBe(3000);

    const db = getDb();
    const [r001] = await db.select().from(restaurants).where(eq(restaurants.id, "R001"));
    const [d0001] = await db.select().from(dishes).where(eq(dishes.id, "D0001"));
    expect(r001?.name).toBe("Chaat Hub 1");
    expect(d0001?.name).toBe("Mysore Masala Dosa");
    expect(d0001?.restaurantId).toBe("R001");
  });

  it("enforces foreign key constraint on dishes.restaurant_id", async () => {
    const db = getDb();
    await expect(
      db.insert(dishes).values({
        id: "D_ORPHAN_TEST",
        restaurantId: "R_NON_EXISTENT",
        name: "Orphan Dish",
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 0,
        allergens: [],
        price: 100,
        prepMinutes: 10,
        rating: 4.0,
      }),
    ).rejects.toThrow();
  });

  it("handles register, duplicate email, password hashing, login, me & profile update", async () => {
    const email = `phase2-${Date.now()}@example.com`;
    createdUserEmails.push(email);

    const reg = await request(app).post("/api/auth/register").send({
      name: "Phase Two User",
      email,
      password: "Password123!",
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 450,
    });
    expect(reg.status).toBe(201);
    expect(typeof reg.body.token).toBe("string");
    expect(reg.body.user.passwordHash).toBeUndefined();

    // Valid token from registration accesses both GET /api/auth/me and GET /api/profile
    const regToken = reg.body.token as string;
    const regMe = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${regToken}`);
    expect(regMe.status).toBe(200);
    expect(regMe.body.user.email).toBe(email);
    const regProfile = await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${regToken}`);
    expect(regProfile.status).toBe(200);
    expect(regProfile.body.profile.diet).toBe("veg");
    expect(regProfile.body.profile.city).toBe("Bengaluru");

    // Duplicate email rejected
    const dup = await request(app).post("/api/auth/register").send({
      name: "Duplicate",
      email,
      password: "Password123!",
    });
    expect(dup.status).toBe(409);

    // Invalid password rejected
    const badLogin = await request(app).post("/api/auth/login").send({
      email,
      password: "WrongPassword!",
    });
    expect(badLogin.status).toBe(401);

    // Successful login
    const login = await request(app).post("/api/auth/login").send({
      email,
      password: "Password123!",
    });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    // GET /api/auth/me
    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(email);
    expect(me.body.profile.diet).toBe("veg");

    // PUT /api/profile
    const upd = await request(app)
      .put("/api/profile")
      .set("Authorization", `Bearer ${token}`)
      .send({ diet: "eggetarian", city: "Jabalpur", budget: 600 });
    expect(upd.status).toBe(200);
    expect(upd.body.profile.diet).toBe("eggetarian");
    expect(upd.body.profile.city).toBe("Jabalpur");
    expect(upd.body.profile.budget).toBe(600);

    // Valid token from login still accesses GET /api/profile and sees persisted update
    const getProfile = await request(app)
      .get("/api/profile")
      .set("Authorization", `Bearer ${token}`);
    expect(getProfile.status).toBe(200);
    expect(getProfile.body.profile.diet).toBe("eggetarian");
    expect(getProfile.body.profile.city).toBe("Jabalpur");
    expect(getProfile.body.profile.budget).toBe(600);

    // Invalid token rejected (deliberate negative test)
    const badTok = await request(app)
      .get("/api/profile")
      .set("Authorization", "Bearer invalid_token_value_123456");
    expect(badTok.status).toBe(401);
  });

  it("creates fresh isolated eval users & hashed tokens on POST /api/eval/token", async () => {
    const r1 = await request(app).post("/api/eval/token").send({
      diet: "jain",
      allergens: ["gluten"],
      city: "Jabalpur",
      budget: 500,
    });
    const r2 = await request(app).post("/api/eval/token").send({
      diet: "eggetarian",
      allergens: [],
      city: "Jabalpur",
      budget: 800,
    });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(Object.keys(r1.body)).toEqual(["token"]);
    expect(r1.body.token).not.toBe(r2.body.token);

    const db = getDb();
    const t1Hash = hashToken(r1.body.token);
    const [storedToken] = await db
      .select()
      .from(apiTokens)
      .where(eq(apiTokens.tokenHash, t1Hash));
    expect(storedToken).toBeDefined();
    expect(storedToken.tokenHash).not.toBe(r1.body.token);
    expect(storedToken.tokenType).toBe("eval");

    const me1 = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${r1.body.token}`);
    const me2 = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${r2.body.token}`);

    expect(me1.status).toBe(200);
    expect(me2.status).toBe(200);
    expect(me1.body.user.id).not.toBe(me2.body.user.id);
    expect(me1.body.profile.diet).toBe("jain");
    expect(me2.body.profile.diet).toBe("eggetarian");
    expect(me1.body.profile.city).toBe("Jabalpur");

    createdUserEmails.push(me1.body.user.email, me2.body.user.email);
  });

  it("reports database connected on GET /health", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.database).toBe("connected");
  });
});
