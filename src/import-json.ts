/**
 * Legacy data importer (`npm run import-json`).
 *
 * Reads the old JSON store format (`data/tickets.json`) and upserts guild
 * configs, tickets, and ticket-number counters into the SQLite database.
 * Existing rows with matching primary keys are updated, making the import
 * idempotent so it can be re-run safely while validating a migration.
 */
import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createDatabase, runMigrations } from "./db.js";
import { guildCounters } from "./schema.js";
import { TicketStore } from "./store.js";
import type { GuildConfig, Ticket } from "./types.js";

/** Narrows an unknown JSON value to a plain object (not null or an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
  if (!isRecord(parsed)) {
    throw new Error(`${sourcePath} does not contain a JSON object.`);
  }
  if (parsed["version"] !== 1) {
    throw new Error(`Unsupported ticket data version in ${sourcePath}: ${String(parsed["version"])}`);
  }
  if (
    !isRecord(parsed["guilds"]) ||
    !Array.isArray(parsed["tickets"]) ||
    !isRecord(parsed["counters"])
  ) {
    throw new Error(`${sourcePath} is missing required sections (guilds, tickets, or counters).`);
  }

  const database = createDatabase(databasePath);
  try {
    // Ensure the target schema exists before importing.
    await runMigrations(database.db);
    const store = new TicketStore(database.db);

    // Import each guild's ticket configuration using the store's upsert path.
    let guildCount = 0;
    for (const [guildId, config] of Object.entries(parsed["guilds"])) {
      if (!isRecord(config)) {
        throw new Error(`Guild config for ${guildId} is not an object.`);
      }
      await store.setGuildConfig(guildId, config as unknown as GuildConfig);
      guildCount += 1;
    }

    // Upsert ticket records; legacy fields missing in the JSON (source,
    // externalId, openedById) are normalized by TicketStore.
    let ticketCount = 0;
    for (const ticket of parsed["tickets"]) {
      if (!isRecord(ticket) || typeof ticket["id"] !== "string") {
        throw new Error("One of the ticket records is malformed.");
      }
      await store.saveTicket(ticket as unknown as Ticket);
      ticketCount += 1;
    }

    // Restore numbering counters so newly opened tickets continue after the
    // highest number that existed in the JSON store.
    let counterCount = 0;
    for (const [guildId, value] of Object.entries(parsed["counters"])) {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
        throw new Error(`Counter for ${guildId} is not a non-negative integer.`);
      }
      await database.db
        .insert(guildCounters)
        .values({ guildId, value })
        .onConflictDoUpdate({
          target: guildCounters.guildId,
          set: { value },
        })
        .run();
      counterCount += 1;
    }

    console.log(
      `[db-import] Imported ${guildCount} guild config(s), ${ticketCount} ticket(s), and ${counterCount} counter(s) from ${sourcePath}.`,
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
