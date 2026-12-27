import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { closeDatabase, verifyDatabaseConnection } from "./db/index.js";
import { logger } from "./utils/logger.js";

async function start() {
  if (!env.DATABASE_URL) {
    logger.error("DATABASE_URL is missing. Copy backend/.env.example to backend/.env and configure Neon PostgreSQL.");
    process.exit(1);
  }

  try {
    await verifyDatabaseConnection();
    logger.info("Database connection verified");
  } catch (err) {
    logger.error("Failed to connect to database", {
      error: err instanceof Error ? err.message : String(err),
    });
    process.exit(1);
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info("Twiggy Genie backend started", {
      port: env.PORT,
      env: env.NODE_ENV,
    });
  });

  const shutdown = async (signal: string) => {
    logger.info("Shutting down server", { signal });
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

start().catch((err) => {
  logger.error("Server failed to start", {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
