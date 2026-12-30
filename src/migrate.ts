/**
 * Standalone database migration entry point (`npm run db-migrate`).
 *
 * Runs the same Drizzle migrations the bot applies on startup without logging
 * in to Discord. Handy for checking database errors directly or preparing a
 * database before first boot.
 */
import "dotenv/config";
import path from "node:path";
import { createDatabase, runMigrations } from "./db.js";

async function main(): Promise<void> {
  // Resolve the same default path as loadConfig so both entry points agree.
  const databasePath = path.resolve(process.env["DATABASE_PATH"]?.trim() || "./data/tickets.sqlite");
  const database = createDatabase(databasePath);

  try {
    // Applies only migrations not yet recorded in Drizzle's journal table.
    await runMigrations(database.db);
    console.log("[db-migrate] Migrations are up to date.");
  } finally {
    // Close even if a migration throws so the process can exit cleanly.
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error("Database migration failed:", error);
  process.exitCode = 1;
});
