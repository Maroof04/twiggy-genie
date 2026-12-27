import {
  pgTable,
  text,
  doublePrecision,
  boolean,
  integer,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const VEG_TYPE_VALUES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPE_VALUES)[number];

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: doublePrecision("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (table) => [
    index("restaurants_city_open_idx").on(table.city, table.isOpen),
    index("restaurants_cuisine_idx").on(table.cuisine),
    check("restaurants_price_band_check", sql`${table.priceBand} BETWEEN 1 AND 3`),
  ],
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    vegType: text("veg_type").$type<VegType>().notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: doublePrecision("rating").notNull(),
  },
  (table) => [
    index("dishes_restaurant_idx").on(table.restaurantId),
    index("dishes_diet_idx").on(table.vegType, table.jainFriendly),
    index("dishes_price_idx").on(table.price),
    index("dishes_allergens_gin_idx").using("gin", table.allergens),
    check("dishes_veg_type_check", sql`${table.vegType} IN ('veg', 'egg', 'nonveg')`),
    // Actual dataset includes spice_level = 0 (430 dishes), so allow 0..5.
    check("dishes_spice_level_check", sql`${table.spiceLevel} BETWEEN 0 AND 5`),
    check("dishes_price_check", sql`${table.price} >= 0`),
    check("dishes_prep_minutes_check", sql`${table.prepMinutes} >= 0`),
  ],
);

export type RestaurantRow = typeof restaurants.$inferSelect;
export type DishRow = typeof dishes.$inferSelect;
