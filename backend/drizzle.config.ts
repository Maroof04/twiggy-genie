import "dotenv/config";
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  // Point to compiled JS so Drizzle Kit's CJS loader resolves NodeNext .js imports cleanly.
  schema: "./dist/db/schema/index.js",
  out: "./src/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
  verbose: true,
  strict: true,
});
