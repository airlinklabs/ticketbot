import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createDatabase, runMigrations } from "./db.js";
import { guildCounters } from "./schema.js";
import { TicketStore } from "./store.js";
import type { GuildConfig, Ticket } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function main(): Promise<void> {
  const databasePath = path.resolve(process.env["DATABASE_PATH"]?.trim() || "./data/tickets.sqlite");
  const sourcePath = path.resolve(
    process.argv[2] ?? path.join(process.env["DATA_DIR"]?.trim() || "./data", "tickets.json"),
  );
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
    await runMigrations(database.db);
    const store = new TicketStore(database.db);

    let guildCount = 0;
    for (const [guildId, config] of Object.entries(parsed["guilds"])) {
      if (!isRecord(config)) {
        throw new Error(`Guild config for ${guildId} is not an object.`);
      }
      await store.setGuildConfig(guildId, config as unknown as GuildConfig);
      guildCount += 1;
    }

    let ticketCount = 0;
    for (const ticket of parsed["tickets"]) {
      if (!isRecord(ticket) || typeof ticket["id"] !== "string") {
        throw new Error("One of the ticket records is malformed.");
      }
      await store.saveTicket(ticket as unknown as Ticket);
      ticketCount += 1;
    }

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
      `[db:import] Imported ${guildCount} guild config(s), ${ticketCount} ticket(s), and ${counterCount} counter(s) from ${sourcePath}.`,
    );
  } finally {
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error("JSON import failed:", error);
  process.exitCode = 1;
});
