/**
 * Legacy data importer CLI (`npm run import-json`).
 *
 * Reads the old JSON store format (`data/tickets.json`) and inserts any missing
 * guild configs, tickets, and ticket-number counters into SQLite. Existing
 * rows are never overwritten and counters are only raised, so running this on
 * every startup is safe and cannot reset newer database state.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createDatabase, runMigrations } from "./db.js";
import { importLegacyData, parseLegacyData } from "./import-legacy.js";

async function main(): Promise<void> {
  // Same default database path as the bot/config loader.
  const databasePath = path.resolve(process.env["DATABASE_PATH"]?.trim() || "./data/tickets.sqlite");

  // Allow overriding the source file via the first CLI argument.
  const sourcePath = path.resolve(
    process.argv[2] ?? path.join(process.env["DATA_DIR"]?.trim() || "./data", "tickets.json"),
  );

  // Parse and validate the legacy file structure before touching the database,
  // so malformed input fails without partially importing records.
  const raw = await readFile(sourcePath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  const legacy = parseLegacyData(parsed);

  const database = createDatabase(databasePath);
  try {
    // Ensure the target schema exists before importing.
    await runMigrations(database.db);
    const counts = await importLegacyData(database.db, legacy);
    console.log(
      `[db-import] Imported ${counts.guilds} guild config(s), ${counts.tickets} ticket(s), and ${counts.counters} counter(s) from ${sourcePath} (skipped ${counts.skippedGuilds} existing guild config(s) and ${counts.skippedTickets} existing ticket(s)).`,
    );
  } finally {
    // Always close the SQLite handle, including on validation/database errors.
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error("JSON import failed:", error);
  process.exitCode = 1;
});
