import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { closeDatabase, getDb, verifyDatabaseConnection } from "../index.js";
import { dishes, restaurants } from "../schema/catalog.js";
import {
  dishSeedSchema,
  restaurantSeedSchema,
  type DishSeedRecord,
  type RestaurantSeedRecord,
} from "../../validators/seed.validators.js";
import { logger } from "../../utils/logger.js";

export interface SeedStats {
  restaurants: {
    imported: number;
    updated: number;
    skipped: number;
    failed: number;
    totalInDb: number;
  };
  dishes: {
    imported: number;
    updated: number;
    skipped: number;
    failed: number;
    totalInDb: number;
  };
}

function resolveDatasetDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(here, "../../../../data/extracted/twiggy_genie_v1");
  if (!fs.existsSync(candidate)) {
    throw new Error(`Extracted dataset directory not found at: ${candidate}`);
  }
  return candidate;
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export async function runSeed(datasetDir = resolveDatasetDir()): Promise<SeedStats> {
  const restaurantsRaw: unknown[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8"),
  );
  const dishesRaw: unknown[] = JSON.parse(
    fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8"),
  );

  const validRestaurants: RestaurantSeedRecord[] = [];
  let restaurantFailed = 0;
  for (const row of restaurantsRaw) {
    const parsed = restaurantSeedSchema.safeParse(row);
    if (!parsed.success) {
      restaurantFailed += 1;
      logger.warn("Skipping invalid restaurant record", {
        issues: parsed.error.issues,
      });
      continue;
    }
    validRestaurants.push(parsed.data);
  }

  const validDishes: DishSeedRecord[] = [];
  let dishFailed = 0;
  for (const row of dishesRaw) {
    const parsed = dishSeedSchema.safeParse(row);
    if (!parsed.success) {
      dishFailed += 1;
      logger.warn("Skipping invalid dish record", {
        issues: parsed.error.issues,
      });
      continue;
    }
    validDishes.push(parsed.data);
  }

  const db = getDb();

  let restaurantImported = 0;
  let restaurantUpdated = 0;
  let restaurantSkipped = 0;

  let dishImported = 0;
  let dishUpdated = 0;
  let dishSkipped = 0;

  await db.transaction(async (tx) => {
    const existingRestaurants = await tx.select().from(restaurants);
    const existingRestaurantMap = new Map(existingRestaurants.map((r) => [r.id, r]));

    for (const r of validRestaurants) {
      const prev = existingRestaurantMap.get(r.id);
      if (!prev) {
        await tx.insert(restaurants).values({
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        });
        restaurantImported += 1;
      } else if (
        prev.name !== r.name ||
        prev.city !== r.city ||
        prev.cuisine !== r.cuisine ||
        prev.description !== r.description ||
        prev.lat !== r.lat ||
        prev.lng !== r.lng ||
        prev.rating !== r.rating ||
        prev.openHours !== r.open_hours ||
        prev.isOpen !== r.is_open ||
        prev.priceBand !== r.price_band
      ) {
        await tx
          .insert(restaurants)
          .values({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            description: r.description,
            lat: r.lat,
            lng: r.lng,
            rating: r.rating,
            openHours: r.open_hours,
            isOpen: r.is_open,
            priceBand: r.price_band,
          })
          .onConflictDoUpdate({
            target: restaurants.id,
            set: {
              name: r.name,
              city: r.city,
              cuisine: r.cuisine,
              description: r.description,
              lat: r.lat,
              lng: r.lng,
              rating: r.rating,
              openHours: r.open_hours,
              isOpen: r.is_open,
              priceBand: r.price_band,
            },
          });
        restaurantUpdated += 1;
      } else {
        restaurantSkipped += 1;
      }
    }

    const existingDishes = await tx.select().from(dishes);
    const existingDishMap = new Map(existingDishes.map((d) => [d.id, d]));

    const toInsert: (typeof dishes.$inferInsert)[] = [];
    for (const d of validDishes) {
      const prev = existingDishMap.get(d.id);
      if (!prev) {
        toInsert.push({
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: d.allergens,
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
        });
        dishImported += 1;
      } else if (
        prev.restaurantId !== d.restaurant_id ||
        prev.name !== d.name ||
        prev.vegType !== d.veg_type ||
        prev.jainFriendly !== d.jain_friendly ||
        prev.spiceLevel !== d.spice_level ||
        !arraysEqual(prev.allergens, d.allergens) ||
        prev.price !== d.price ||
        prev.prepMinutes !== d.prep_minutes ||
        prev.rating !== d.rating
      ) {
        await tx
          .insert(dishes)
          .values({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          })
          .onConflictDoUpdate({
            target: dishes.id,
            set: {
              restaurantId: d.restaurant_id,
              name: d.name,
              vegType: d.veg_type,
              jainFriendly: d.jain_friendly,
              spiceLevel: d.spice_level,
              allergens: d.allergens,
              price: d.price,
              prepMinutes: d.prep_minutes,
              rating: d.rating,
            },
          });
        dishUpdated += 1;
      } else {
        dishSkipped += 1;
      }
    }

    // Batch insert new dishes for fast initial seeding.
    const BATCH_SIZE = 500;
    for (let i = 0; i < toInsert.length; i += BATCH_SIZE) {
      await tx.insert(dishes).values(toInsert.slice(i, i + BATCH_SIZE));
    }
  });

  const [rCountRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(restaurants);
  const [dCountRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(dishes);

  const stats: SeedStats = {
    restaurants: {
      imported: restaurantImported,
      updated: restaurantUpdated,
      skipped: restaurantSkipped,
      failed: restaurantFailed,
      totalInDb: rCountRow?.count ?? 0,
    },
    dishes: {
      imported: dishImported,
      updated: dishUpdated,
      skipped: dishSkipped,
      failed: dishFailed,
      totalInDb: dCountRow?.count ?? 0,
    },
  };

  if (stats.restaurants.totalInDb !== 120 || stats.dishes.totalInDb !== 3000) {
    throw new Error(
      `Unexpected dataset counts after seeding: restaurants=${stats.restaurants.totalInDb} (expected 120), dishes=${stats.dishes.totalInDb} (expected 3000)`,
    );
  }

  return stats;
}

async function main() {
  await verifyDatabaseConnection();
  const stats = await runSeed();
  logger.info("Dataset seeding completed", stats as unknown as Record<string, unknown>);
  await closeDatabase();
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  main().catch(async (err) => {
    logger.error("Dataset seeding failed", {
      error: err instanceof Error ? err.message : String(err),
    });
    await closeDatabase();
    process.exit(1);
  });
}
