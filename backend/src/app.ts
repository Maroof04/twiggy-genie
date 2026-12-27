import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error.middleware.js";
import { agentRouter } from "./routes/agent.routes.js";
import { authRouter } from "./routes/auth.routes.js";
import { cartRouter } from "./routes/cart.routes.js";
import { evalRouter } from "./routes/eval.routes.js";
import { healthRouter } from "./routes/health.routes.js";
import { orderRouter } from "./routes/order.routes.js";
import { profileRouter } from "./routes/profile.routes.js";
import { restaurantRouter } from "./routes/restaurant.routes.js";
import { mcpRouter } from "./mcp/transport.js";
import { logger } from "./utils/logger.js";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);

  const allowedOrigins = env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean);
  app.use(
    cors({
      origin: allowedOrigins.length > 0 ? allowedOrigins : true,
      allowedHeaders: ["Content-Type", "Authorization", "Mcp-Session-Id"],
      credentials: true,
    }),
  );

  app.use(express.json({ limit: "1mb" }));

  // Lightweight structured request logging (never logs Authorization headers)
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      logger.info("HTTP request", {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
      });
    });
    next();
  });

  app.use(healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/profile", profileRouter);
  app.use("/api/eval", evalRouter);
  app.use("/api/restaurants", restaurantRouter);
  app.use("/api/cart", cartRouter);
  app.use("/api/orders", orderRouter);
  app.use("/api/agent", agentRouter);
  app.use("/mcp", mcpRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
