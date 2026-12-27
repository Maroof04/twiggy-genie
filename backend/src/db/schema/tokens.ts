import { pgTable, uuid, text, timestamp, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users.js";

export const TOKEN_TYPE_VALUES = ["user", "eval"] as const;
export type TokenType = (typeof TOKEN_TYPE_VALUES)[number];

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    tokenType: text("token_type").$type<TokenType>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("api_tokens_user_idx").on(table.userId),
    check("api_tokens_type_check", sql`${table.tokenType} IN ('user', 'eval')`),
  ],
);

export type ApiTokenRow = typeof apiTokens.$inferSelect;
