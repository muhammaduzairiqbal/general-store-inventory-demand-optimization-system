import { createApp } from "./app.js";
import { openDatabase } from "./db.js";
import { seedDatabase } from "./seed.js";

const port = Number(process.env.PORT ?? 4000);
const dbPath = process.env.DATABASE_PATH ?? "./data/store.db";

const db = openDatabase(dbPath);
seedDatabase(db);

createApp(db).listen(port, () => {
  console.log(`General Store Inventory API listening on http://localhost:${port}`);
  console.log(`Database: ${dbPath} (seeded automatically on first run)`);
});
