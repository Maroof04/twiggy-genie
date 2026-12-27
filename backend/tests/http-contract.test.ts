import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";

const app = createApp();

describe("HTTP contract tests (no DB required)", () => {
  it("returns 404 JSON for unknown routes", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("ROUTE_NOT_FOUND");
  });

  it("returns 401 when calling protected routes without Bearer token", async () => {
    for (const req of [
      request(app).get("/api/auth/me"),
      request(app).get("/api/profile"),
      request(app).put("/api/profile").send({ city: "Pune" }),
    ]) {
      const res = await req;
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("MISSING_TOKEN");
    }
  });

  it("rejects invalid POST /api/eval/token payloads with 400", async () => {
    const res = await request(app).post("/api/eval/token").send({
      diet: "invalid_diet",
      allergens: [],
      city: "Jabalpur",
      budget: -5,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects userId spoofing on POST /api/eval/token with 400", async () => {
    const res = await request(app).post("/api/eval/token").send({
      diet: "veg",
      allergens: [],
      city: "Jabalpur",
      budget: 500,
      userId: "fake-user-id",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("rejects malformed JSON body with 400", async () => {
    const res = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_JSON");
  });
});
