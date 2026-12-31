/**
 * Legacy JSON import logic shared by the `import-json` CLI and tests.
 *
 * The import is intentionally non-destructive: on a fresh database every
 * legacy record is inserted, but re-running it later never overwrites newer
 * SQLite state (config changes, closed tickets, ticket numbers allocated after
 * the import). This matters because hosting startup scripts may run the
 * importer on every boot while `data/tickets.json` remains frozen at the
 * moment of migration.
 */
import type { AppDatabase } from "./db.js";
import { TicketStore } from "./store.js";
import type { GuildConfig, Ticket } from "./types.js";

/** Shape of a validated legacy `tickets.json` document. */
export interface LegacyData {
  guilds: Record<string, unknown>;
  tickets: unknown[];
  counters: Record<string, unknown>;
}

/** Counts returned by `importLegacyData` for CLI reporting and tests. */
export interface ImportCounts {
  guilds: number;
  tickets: number;
  counters: number;
  skippedGuilds: number;
  skippedTickets: number;
}

/** Narrows an unknown JSON value to a plain object (not null or an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses and validates the legacy file structure before any DB work. */
export function parseLegacyData(parsed: unknown): LegacyData {
  if (!isRecord(parsed)) {
    throw new Error("Legacy ticket data does not contain a JSON object.");
  }
  if (parsed["version"] !== 1) {
    throw new Error(`Unsupported ticket data version: ${String(parsed["version"])}`);
  }
  if (
    !isRecord(parsed["guilds"]) ||
    !Array.isArray(parsed["tickets"]) ||
    !isRecord(parsed["counters"])
  ) {
    throw new Error("Legacy ticket data is missing required sections (guilds, tickets, or counters).");
  }
  return {
    guilds: parsed["guilds"],
    tickets: parsed["tickets"],
    counters: parsed["counters"],
  };
}

/**
 * Imports legacy guild configs, tickets, and counters into SQLite.
 *
 * Existing rows are skipped rather than overwritten. Counters are only ever
 * raised, and are also synchronized to the highest imported ticket number so
 * the first new ticket after an import cannot collide with an existing one.
 */
export async function importLegacyData(
  db: AppDatabase,
  legacy: LegacyData,
): Promise<ImportCounts> {
  const store = new TicketStore(db);
  const counts: ImportCounts = {
    guilds: 0,
    tickets: 0,
    counters: 0,
    skippedGuilds: 0,
    skippedTickets: 0,
  };

  // Import each guild's ticket configuration only when it does not already
  // exist; admins may have changed configuration since the first import.
  for (const [guildId, config] of Object.entries(legacy.guilds)) {
    if (!isRecord(config)) {
      throw new Error(`Guild config for ${guildId} is not an object.`);
    }
    if (await store.getGuildConfig(guildId)) {
      counts.skippedGuilds += 1;
      continue;
    }
    await store.setGuildConfig(guildId, config as unknown as GuildConfig);
    counts.guilds += 1;
  }

  // Track the highest imported ticket number per guild even for skipped rows,
  // so stale JSON counters can never move numbering backwards.
  const minimumCounterByGuild = new Map<string, number>();
  const bumpCounter = (guildId: string, value: number): void => {
    minimumCounterByGuild.set(
      guildId,
      Math.max(minimumCounterByGuild.get(guildId) ?? 0, value),
    );
  };

  // Insert only tickets that are not already present in SQLite.
  for (const ticket of legacy.tickets) {
    if (!isRecord(ticket) || typeof ticket["id"] !== "string") {
      throw new Error("One of the ticket records is malformed.");
    }
    const guildId = typeof ticket["guildId"] === "string" ? ticket["guildId"] : null;
    const number = ticket["number"];
    if (guildId && typeof number === "number" && Number.isInteger(number) && number > 0) {
      bumpCounter(guildId, number);
    }
    if (await store.getTicketById(ticket["id"])) {
      counts.skippedTickets += 1;
      continue;
    }
    await store.addTicket(ticket as unknown as Ticket);
    counts.tickets += 1;
  }

  // Validate every legacy counter, then raise the stored counter to the max
  // of the legacy value, existing DB counter, and highest ticket number.
  for (const [guildId, value] of Object.entries(legacy.counters)) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new Error(`Counter for ${guildId} is not a non-negative integer.`);
    }
    bumpCounter(guildId, value);
    counts.counters += 1;
  }

  for (const [guildId, minimumValue] of minimumCounterByGuild) {
    await store.raiseTicketCounter(guildId, minimumValue);
  }

  return counts;
}
