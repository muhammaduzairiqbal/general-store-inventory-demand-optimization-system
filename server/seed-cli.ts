import fs from "node:fs";
import { openDatabase } from "./db.js";
import { seedDatabase } from "./seed.js";

const dbPath = process.env.DATABASE_PATH ?? "./data/store.db";
if (process.argv.includes("--force")) {
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(dbPath + suffix)) fs.rmSync(dbPath + suffix);
  }
  console.log(`Removed existing database at ${dbPath}`);
}
const db = openDatabase(dbPath);
seedDatabase(db);
const products = db.prepare("SELECT COUNT(*) AS n FROM products").get() as { n: number };
const sales = db.prepare("SELECT COUNT(*) AS n FROM sales").get() as { n: number };
console.log(`Seeded ${dbPath}: ${products.n} products, ${sales.n} sales invoices.`);
