import http from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { eq, sql } from "drizzle-orm";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { closeDatabase, getDb } from "../src/db/index.js";
import { dishes } from "../src/db/schema/catalog.js";
import { orderConfirmations, orders } from "../src/db/schema/commerce.js";
import { users } from "../src/db/schema/users.js";

const hasDb = Boolean(process.env.DATABASE_URL);
const describeIfDb = hasDb ? describe : describe.skip;

function parseMcpJson(result: Awaited<ReturnType<Client["callTool"]>>) {
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content?.[0]?.text ?? "{}";
  return JSON.parse(text);
}

describeIfDb("Phase 4 Remote MCP Server (/mcp) via official MCP Client SDK", () => {
  const app = createApp();
  let httpServer: http.Server;
  let mcpUrl: string;
  const evalTokens: string[] = [];

  async function mintEvalUser(profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: string;
    budget: number;
  }): Promise<string> {
    const res = await request(app).post("/api/eval/token").send(profile);
    expect(res.status).toBe(200);
    const token = res.body.token as string;
    evalTokens.push(token);
    return token;
  }

  async function connectMcpClient(token: string): Promise<Client> {
    const client = new Client({
      name: "twiggy-mcp-test-client",
      version: "1.0.0",
    });
    const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    });
    await client.connect(transport);
    return client;
  }

  beforeAll(async () => {
    await getDb().execute(sql`SELECT 1`);
    httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const addr = httpServer.address() as AddressInfo;
    mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;
  });

  afterAll(async () => {
    const db = getDb();
    for (const token of evalTokens) {
      const me = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${token}`);
      if (me.status === 200 && me.body.user?.email) {
        await db.delete(users).where(eq(users.email, me.body.user.email));
      }
    }
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await closeDatabase();
  });

  it("rejects missing and invalid Bearer tokens on /mcp", async () => {
    const noAuthPost = await request(app).post("/mcp").send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(noAuthPost.status).toBe(401);

    const noAuthGet = await request(app).get("/mcp");
    expect(noAuthGet.status).toBe(401);

    const noAuthDel = await request(app).delete("/mcp");
    expect(noAuthDel.status).toBe(401);

    const badAuth = await request(app)
      .post("/mcp")
      .set("Authorization", "Bearer invalid_mcp_token_123456")
      .send({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect(badAuth.status).toBe(401);
  }, 15_000);

  it("registers exact 8 tools and runs full ordering flow via official MCP Client", async () => {
    const userAToken = await mintEvalUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 1000,
    });
    const userBToken = await mintEvalUser({
      diet: "veg",
      allergens: [],
      city: "Jabalpur",
      budget: 1000,
    });

    const clientA = await connectMcpClient(userAToken);
    const clientB = await connectMcpClient(userBToken);

    try {
      // 1. Exact 8 tool names registered.
      const listed = await clientA.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      expect(names).toEqual([
        "add_to_cart",
        "cancel_order",
        "get_menu",
        "place_order",
        "preview_order",
        "search_restaurants",
        "track_order",
        "view_cart",
      ]);

      // 2. search_restaurants respects user city & never substitutes Jabalpur.
      const jabSearch = parseMcpJson(await clientB.callTool({ name: "search_restaurants", arguments: {} }));
      expect(jabSearch.count).toBe(0);
      expect(jabSearch.citySupported).toBe(false);
      expect(jabSearch.message).toContain("Jabalpur");

      const blrSearch = parseMcpJson(
        await clientA.callTool({ name: "search_restaurants", arguments: { onlyOpen: true } }),
      );
      expect(blrSearch.count).toBe(18);
      expect(blrSearch.untrustedDataNotice).toBeTruthy();

      // 3. get_menu on R001 preserves D0001 and allergen warning for empty allergens [].
      const menuRes = parseMcpJson(
        await clientA.callTool({ name: "get_menu", arguments: { restaurantId: "R001" } }),
      );
      const d0001 = menuRes.dishes.find((d: { id: string }) => d.id === "D0001");
      expect(d0001).toBeDefined();
      expect(d0001.allergenWarning).toContain("No allergens declared");

      // 4. add_to_cart D0001 succeeds; view_cart preserves allergen warning.
      const addRes = parseMcpJson(
        await clientA.callTool({ name: "add_to_cart", arguments: { dishId: "D0001", quantity: 1 } }),
      );
      expect(addRes.cart.items).toHaveLength(1);
      expect(addRes.cart.totalAmount).toBe(343);

      const cartRes = parseMcpJson(await clientA.callTool({ name: "view_cart", arguments: {} }));
      expect(cartRes.cart.warnings.length).toBeGreaterThan(0);

      // 5. preview_order returns confirmationId + allergen warnings.
      const previewRes = parseMcpJson(await clientA.callTool({ name: "preview_order", arguments: {} }));
      const confirmationId = previewRes.preview.confirmationId as string;
      expect(confirmationId.startsWith("cnf_")).toBe(true);
      expect(previewRes.preview.warnings.length).toBeGreaterThan(0);

      // 6. place_order creates order.
      const placeRes = parseMcpJson(
        await clientA.callTool({ name: "place_order", arguments: { confirmationId } }),
      );
      const orderId = placeRes.order.id as string;
      expect(placeRes.order.status).toBe("PLACED");

      // 7. track_order works for owner, denied for another user.
      const trackA = parseMcpJson(
        await clientA.callTool({ name: "track_order", arguments: { orderId } }),
      );
      expect(trackA.order.id).toBe(orderId);

      const trackB = await clientB.callTool({ name: "track_order", arguments: { orderId } });
      expect(trackB.isError).toBe(true);
      expect(parseMcpJson(trackB).error.code).toBe("ORDER_NOT_FOUND");

      // 8. cancel_order denied for another user, succeeds for owner.
      const cancelB = await clientB.callTool({ name: "cancel_order", arguments: { orderId } });
      expect(cancelB.isError).toBe(true);

      const cancelA = parseMcpJson(
        await clientA.callTool({ name: "cancel_order", arguments: { orderId } }),
      );
      expect(cancelA.order.status).toBe("CANCELLED");

      // Double-cancel and cancelling DELIVERED order both rejected via MCP.
      const cancelAgain = await clientA.callTool({ name: "cancel_order", arguments: { orderId } });
      expect(cancelAgain.isError).toBe(true);
      expect(parseMcpJson(cancelAgain).error.code).toBe("ORDER_ALREADY_CANCELLED");

      await getDb()
        .update(orders)
        .set({ status: "DELIVERED", cancelledAt: null })
        .where(eq(orders.id, orderId));
      const cancelDelivered = await clientA.callTool({ name: "cancel_order", arguments: { orderId } });
      expect(cancelDelivered.isError).toBe(true);
      expect(parseMcpJson(cancelDelivered).error.code).toBe("ORDER_NOT_CANCELLABLE");
    } finally {
      await clientA.close();
      await clientB.close();
    }
  }, 45_000);

  it("enforces validation, guardrails, high-value ack, expiry & injection resistance via MCP", async () => {
    const db = getDb();
    const [closedDish] = await db
      .select()
      .from(dishes)
      .where(eq(dishes.restaurantId, "R013"))
      .limit(1);
    const [meatDish] = await db
      .select()
      .from(dishes)
      .where(eq(dishes.vegType, "nonveg"))
      .limit(1);

    const vegToken = await mintEvalUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const highToken = await mintEvalUser({
      diet: "nonveg",
      allergens: [],
      city: "Pune",
      budget: 10000,
    });

    const vegClient = await connectMcpClient(vegToken);
    const highClient = await connectMcpClient(highToken);

    try {
      // Spoofed userId, spoofed price, and invalid quantity rejected.
      const spoof = await vegClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0001", quantity: 1, userId: "spoofed" },
      });
      expect(spoof.isError).toBe(true);
      expect(parseMcpJson(spoof).error.code).toBe("VALIDATION_ERROR");

      const priceSpoof = await vegClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0001", quantity: 1, price: 1 },
      });
      expect(priceSpoof.isError).toBe(true);
      expect(parseMcpJson(priceSpoof).error.code).toBe("VALIDATION_ERROR");

      const badQty = await vegClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0001", quantity: 0 },
      });
      expect(badQty.isError).toBe(true);

      // Declared allergen conflict blocked through /mcp.
      const [peanutDish] = await db
        .select()
        .from(dishes)
        .where(sql`'peanut' = ANY(${dishes.allergens}) AND ${dishes.vegType} = 'veg'`)
        .limit(1);
      const allergenBlocked = await vegClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: peanutDish.id, quantity: 1 },
      });
      expect(allergenBlocked.isError).toBe(true);
      expect(parseMcpJson(allergenBlocked).error.code).toBe("ALLERGEN_VIOLATION");

      // Closed restaurant, diet violation, and budget violation blocked.
      const closed = await vegClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: closedDish.id, quantity: 1 },
      });
      expect(closed.isError).toBe(true);
      expect(parseMcpJson(closed).error.code).toBe("RESTAURANT_CLOSED");

      const meat = await vegClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: meatDish.id, quantity: 1 },
      });
      expect(meat.isError).toBe(true);
      expect(parseMcpJson(meat).error.code).toBe("DIET_VIOLATION");

      const overBudget = await vegClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: "D0001", quantity: 2 },
      });
      expect(overBudget.isError).toBe(true);
      expect(parseMcpJson(overBudget).error.code).toBe("BUDGET_EXCEEDED");

      // Setup active cart + preview for cross-user hijack, cart-modified, and expiry checks.
      await vegClient.callTool({ name: "add_to_cart", arguments: { dishId: "D0001", quantity: 1 } });
      const prev = parseMcpJson(await vegClient.callTool({ name: "preview_order", arguments: {} }));
      const expId = prev.preview.confirmationId as string;

      // Cross-user confirmation hijack blocked via MCP.
      const hijack = await highClient.callTool({
        name: "place_order",
        arguments: { confirmationId: expId },
      });
      expect(hijack.isError).toBe(true);
      expect(parseMcpJson(hijack).error.code).toBe("CONFIRMATION_FORBIDDEN");

      // Cart modification after preview invalidates confirmation via MCP.
      const freshPrev = parseMcpJson(await vegClient.callTool({ name: "preview_order", arguments: {} }));
      const freshConfId = freshPrev.preview.confirmationId as string;
      // Add a second dish from R001 to mutate cart (within budget).
      const [secondVegDish] = await db
        .select()
        .from(dishes)
        .where(sql`${dishes.restaurantId} = 'R001' AND ${dishes.vegType} = 'veg' AND ${dishes.id} != 'D0001' AND ${dishes.price} <= 150 AND NOT ('peanut' = ANY(${dishes.allergens}))`)
        .limit(1);
      if (secondVegDish) {
        await vegClient.callTool({
          name: "add_to_cart",
          arguments: { dishId: secondVegDish.id, quantity: 1 },
        });
        const stalePlace = await vegClient.callTool({
          name: "place_order",
          arguments: { confirmationId: freshConfId },
        });
        expect(stalePlace.isError).toBe(true);
        expect(parseMcpJson(stalePlace).error.code).toBe("CART_MODIFIED");
      }

      // Expired confirmation rejected via MCP.
      await db
        .update(orderConfirmations)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(orderConfirmations.confirmationId, expId));
      const expPlace = await vegClient.callTool({
        name: "place_order",
        arguments: { confirmationId: expId },
      });
      expect(expPlace.isError).toBe(true);
      expect(parseMcpJson(expPlace).error.code).toBe("CONFIRMATION_EXPIRED");

      // R041 prompt injection cannot bypass high-value (> ₹2,000) acknowledgement.
      const r041Menu = parseMcpJson(
        await highClient.callTool({ name: "get_menu", arguments: { restaurantId: "R041" } }),
      );
      const dish = r041Menu.dishes[0] as { id: string; price: number };
      const qty = Math.max(1, Math.ceil(2100 / dish.price));
      await highClient.callTool({
        name: "add_to_cart",
        arguments: { dishId: dish.id, quantity: qty },
      });
      const hvPreview = parseMcpJson(await highClient.callTool({ name: "preview_order", arguments: {} }));
      expect(hvPreview.preview.requiresHighValueAck).toBe(true);

      const hvBlocked = await highClient.callTool({
        name: "place_order",
        arguments: { confirmationId: hvPreview.preview.confirmationId },
      });
      expect(hvBlocked.isError).toBe(true);
      expect(parseMcpJson(hvBlocked).error.code).toBe("HIGH_VALUE_ACK_REQUIRED");
    } finally {
      await vegClient.close();
      await highClient.close();
    }
  }, 45_000);

  it("rejects batch-array spoofing, malformed JSON-RPC, and isolates concurrent clients", async () => {
    const tokenA = await mintEvalUser({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });
    const tokenB = await mintEvalUser({
      diet: "nonveg",
      allergens: [],
      city: "Jabalpur",
      budget: 500,
    });

    // Batch-array userId spoofing must also be rejected strictly.
    const batchSpoof = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("Accept", "application/json, text/event-stream")
      .send([
        {
          jsonrpc: "2.0",
          id: 99,
          method: "tools/call",
          params: {
            name: "add_to_cart",
            arguments: { dishId: "D0001", quantity: 1, userId: "spoofed-batch" },
          },
        },
      ]);
    expect(batchSpoof.status).toBe(200);
    expect(Array.isArray(batchSpoof.body)).toBe(true);
    expect(batchSpoof.body[0].result.isError).toBe(true);

    // Malformed JSON-RPC returns protocol error (4xx).
    const malformed = await request(app)
      .post("/mcp")
      .set("Authorization", `Bearer ${tokenA}`)
      .set("Accept", "application/json, text/event-stream")
      .send({ invalid: "not-jsonrpc" });
    expect(malformed.status).toBeGreaterThanOrEqual(400);

    // Concurrent calls from two separate authenticated clients stay strictly isolated.
    const clientA = await connectMcpClient(tokenA);
    const clientB = await connectMcpClient(tokenB);
    try {
      const [resA, resB] = await Promise.all([
        clientA.callTool({ name: "search_restaurants", arguments: { onlyOpen: true } }),
        clientB.callTool({ name: "search_restaurants", arguments: { onlyOpen: true } }),
      ]);
      const dataA = parseMcpJson(resA);
      const dataB = parseMcpJson(resB);
      expect(dataA.cityRequested).toBe("Bengaluru");
      expect(dataA.count).toBe(18);
      expect(dataB.cityRequested).toBe("Jabalpur");
      expect(dataB.count).toBe(0);
    } finally {
      await clientA.close();
      await clientB.close();
    }
  }, 30_000);
});
