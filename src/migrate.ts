import "dotenv/config";
import path from "node:path";
import { createDatabase, runMigrations } from "./db.js";

async function main(): Promise<void> {
  const databasePath = path.resolve(process.env["DATABASE_PATH"]?.trim() || "./data/tickets.sqlite");
  const database = createDatabase(databasePath);
  try {
    await runMigrations(database.db);
    console.log("[db-migrate] Migrations are up to date.");
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error("Database migration failed:", error);
  process.exitCode = 1;
});
