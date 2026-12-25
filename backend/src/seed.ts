import { PrismaClient } from "@prisma/client";
import * as fs from "fs";
import * as path from "path";

const db = new PrismaClient();

function resolveDatasetDir(): string {
  if (process.env.DATASET_DIR) return path.resolve(process.env.DATASET_DIR);
  const candidates = [
    path.resolve(__dirname, "../../dataset"), // tsx src/seed.ts -> backend/src/../../dataset
    path.resolve(__dirname, "../../../dataset"), // compiled dist -> project root/dataset
    path.resolve(process.cwd(), "dataset"),
    path.resolve(process.cwd(), "../dataset"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, "restaurants.json")) && fs.existsSync(path.join(c, "dishes.json"))) return c;
  }
  return candidates[0];
}

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

function normalizeAllergens(a: any): string[] {
  if (Array.isArray(a)) return a.filter((x) => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
  if (typeof a === "string") return a.split(";").map((s) => s.trim()).filter(Boolean);
  return [];
}

async function main() {
  const datasetDir = resolveDatasetDir();
  const restaurantsRaw = fs.readFileSync(path.join(datasetDir, "restaurants.json"), "utf8");
  const dishesRaw = fs.readFileSync(path.join(datasetDir, "dishes.json"), "utf8");
  const restaurants: RawRestaurant[] = JSON.parse(restaurantsRaw);
  const dishes: RawDish[] = JSON.parse(dishesRaw);

  console.log(`Seeding ${restaurants.length} restaurants and ${dishes.length} dishes from ${datasetDir}...`);

  const restaurantIds = new Set(restaurants.map((r) => r.id));
  const invalid: Array<{ kind: string; id: string; reason: string }> = [];

  // Upsert restaurants (idempotent, preserves original IDs)
  for (const r of restaurants) {
    try {
      await db.restaurant.upsert({
        where: { id: r.id },
        update: {
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          latitude: r.lat,
          longitude: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        },
        create: {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          latitude: r.lat,
          longitude: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        },
      });
    } catch (e: any) {
      invalid.push({ kind: "restaurant", id: r.id, reason: e?.message ?? String(e) });
    }
  }

  // Upsert dishes (idempotent, preserves original IDs, validates restaurant reference)
  for (const d of dishes) {
    if (!restaurantIds.has(d.restaurant_id)) {
      invalid.push({ kind: "dish", id: d.id, reason: `missing restaurant ${d.restaurant_id}` });
      continue;
    }
    try {
      await db.dish.upsert({
        where: { id: d.id },
        update: {
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: normalizeAllergens(d.allergens),
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
          isAvailable: true,
        },
        create: {
          id: d.id,
          restaurantId: d.restaurant_id,
          name: d.name,
          vegType: d.veg_type,
          jainFriendly: d.jain_friendly,
          spiceLevel: d.spice_level,
          allergens: normalizeAllergens(d.allergens),
          price: d.price,
          prepMinutes: d.prep_minutes,
          rating: d.rating,
          isAvailable: true,
        },
      });
    } catch (e: any) {
      invalid.push({ kind: "dish", id: d.id, reason: e?.message ?? String(e) });
    }
  }

  const counts = {
    restaurants: await db.restaurant.count(),
    dishes: await db.dish.count(),
  };

  if (invalid.length > 0) {
    console.warn(`\n${invalid.length} record(s) could not be imported:`);
    for (const i of invalid.slice(0, 50)) console.warn(`  - ${i.kind} ${i.id}: ${i.reason}`);
    if (invalid.length > 50) console.warn(`  ... and ${invalid.length - 50} more`);
  } else {
    console.log("All records imported successfully (no invalid records).");
  }

  console.log(`Database counts -> restaurants: ${counts.restaurants}, dishes: ${counts.dishes}`);
  console.log("Seed complete (idempotent upsert).");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await db.$disconnect();
  });
