import { Router } from "express";
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";

export const healthRouter = Router();

healthRouter.get("/health", async (_req, res) => {
  const startedAt = Date.now();
  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    res.status(200).json({
      status: "ok",
      service: "twiggy-genie-backend",
      phase: 2,
      database: "connected",
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  } catch {
    res.status(503).json({
      status: "degraded",
      service: "twiggy-genie-backend",
      phase: 2,
      database: "disconnected",
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  }
});
