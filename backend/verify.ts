import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();

async function main() {
  const r = await db.restaurant.count();
  const d = await db.dish.count();
  const u = await db.user.count();
  console.log(`Restaurants: ${r}`);
  console.log(`Dishes: ${d}`);
  console.log(`Users: ${u}`);
  await db.$disconnect();
}

main();
