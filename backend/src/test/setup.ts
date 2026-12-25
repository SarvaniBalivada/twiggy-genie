import { PrismaClient } from "@prisma/client";
import { execSync } from "child_process";

const db = new PrismaClient();

export async function setupTestDb() {
  // Push schema to test database
  try {
    execSync("npx prisma db push --force-reset --skip-generate", {
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL },
      stdio: "pipe",
    });
  } catch (e) {
    console.warn("db push warning:", e);
  }
}

export async function teardownTestDb() {
  await db.$disconnect();
}

export async function cleanDb() {
  await db.orderItem.deleteMany();
  await db.order.deleteMany();
  await db.orderConfirmation.deleteMany();
  await db.cartItem.deleteMany();
  await db.deliveryAddress.deleteMany();
  await db.userProfile.deleteMany();
  await db.user.deleteMany();
  await db.dish.deleteMany();
  await db.restaurant.deleteMany();
}

export { db };
