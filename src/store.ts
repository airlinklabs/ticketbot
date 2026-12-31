/**
 * SQLite persistence layer for tickets, guild configs, and ticket counters.
 *
 * All SQL is expressed through Drizzle ORM query builders and schema tables
 * from `schema.ts`. Methods are declared async to match the rest of the
 * service layer even though better-sqlite3 executes synchronously.
 *
 * Small mapper functions convert between database rows (which use nullable
 * columns) and the app's domain types (which use optional fields).
 */
import { and, eq, sql } from "drizzle-orm";
import type { AppDatabase } from "./db.js";
import { guildConfigs, guildCounters, tickets } from "./schema.js";
import type { GuildConfig, Ticket, TicketMetadata, TicketStats } from "./types.js";

/** Inferred SELECT row shape for the `tickets` table. */
type TicketRow = typeof tickets.$inferSelect;
/** Inferred INSERT/upsert shape for the `tickets` table. */
type TicketInsert = typeof tickets.$inferInsert;

/** Parses stored ticket metadata JSON, ignoring malformed legacy values. */
function parseTicketMetadata(raw: string | null): TicketMetadata | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as TicketMetadata;
  } catch {
    return null;
  }
}

/** Converts a database row into the app's `Ticket` domain object. */
function toTicket(row: TicketRow): Ticket {
  return {
    id: row.id,
    guildId: row.guildId,
    channelId: row.channelId,
    messageId: row.messageId,
    ownerId: row.ownerId,
    openedById: row.openedById,
    number: row.number,
    subject: row.subject,
    details: row.details,
    status: row.status,
    claimedBy: row.claimedBy,
    createdAt: row.createdAt,
    closedAt: row.closedAt,
    closedBy: row.closedBy,
    closeReason: row.closeReason,
    source: row.source,
    type: row.type,
    metadata: parseTicketMetadata(row.metadata),
    externalId: row.externalId,
  };
}

/**
 * Converts a `Ticket` domain object into a row for insert/upsert.
 * Optional fields get explicit defaults so NOT NULL columns are always filled
 * (legacy tickets without a source become "discord").
 */
function toTicketRow(ticket: Ticket): TicketInsert {
  return {
    id: ticket.id,
    guildId: ticket.guildId,
    channelId: ticket.channelId,
    messageId: ticket.messageId,
    ownerId: ticket.ownerId,
    openedById: ticket.openedById ?? null,
    number: ticket.number,
    subject: ticket.subject,
    details: ticket.details,
    status: ticket.status,
    claimedBy: ticket.claimedBy,
    createdAt: ticket.createdAt,
    closedAt: ticket.closedAt,
    closedBy: ticket.closedBy,
    closeReason: ticket.closeReason,
    source: ticket.source ?? "discord",
    type: ticket.type ?? "regular",
    metadata: ticket.metadata ? JSON.stringify(ticket.metadata) : null,
    externalId: ticket.externalId ?? null,
  };
}

/** Converts a `guild_configs` row into a `GuildConfig` (guildId stays as the key). */
function toGuildConfig(row: typeof guildConfigs.$inferSelect): GuildConfig {
  return {
    staffRoleId: row.staffRoleId,
    categoryId: row.categoryId,
    logChannelId: row.logChannelId,
    maxOpenPerUser: row.maxOpenPerUser,
  };
}

/**
 * SQLite-backed ticket storage using Drizzle ORM.
 *
 * All methods are safe to call from both interaction handlers and webhook
 * requests. Uniqueness constraints in the schema back up lookups such as
 * channel IDs, ticket numbers, and webhook external IDs.
 */
export class TicketStore {
  constructor(private readonly db: AppDatabase) {}

  /** Returns the saved configuration for a guild, or undefined if not configured. */
  async getGuildConfig(guildId: string): Promise<GuildConfig | undefined> {
    const row = this.db
      .select()
      .from(guildConfigs)
      .where(eq(guildConfigs.guildId, guildId))
      .get();
    return row ? toGuildConfig(row) : undefined;
  }

  /** Inserts or replaces a guild's configuration (upsert on `guildId`). */
  async setGuildConfig(guildId: string, config: GuildConfig): Promise<void> {
    this.db
      .insert(guildConfigs)
      .values({
        guildId,
        staffRoleId: config.staffRoleId,
        categoryId: config.categoryId,
        logChannelId: config.logChannelId,
        maxOpenPerUser: config.maxOpenPerUser,
      })
      .onConflictDoUpdate({
        target: guildConfigs.guildId,
        set: {
          staffRoleId: config.staffRoleId,
          categoryId: config.categoryId,
          logChannelId: config.logChannelId,
          maxOpenPerUser: config.maxOpenPerUser,
        },
      })
      .run();
  }

  /** Removes a guild's stored configuration. No-op if it does not exist. */
  async deleteGuildConfig(guildId: string): Promise<void> {
    this.db.delete(guildConfigs).where(eq(guildConfigs.guildId, guildId)).run();
  }

  /** Looks up a ticket (open or closed) by its Discord channel ID. */
  async getTicketByChannel(channelId: string): Promise<Ticket | undefined> {
    const row = this.db
      .select()
      .from(tickets)
      .where(eq(tickets.channelId, channelId))
      .get();
    return row ? toTicket(row) : undefined;
  }

  /** Looks up a ticket (open or closed) by its application id. */
  async getTicketById(ticketId: string): Promise<Ticket | undefined> {
    const row = this.db
      .select()
      .from(tickets)
      .where(eq(tickets.id, ticketId))
      .get();
    return row ? toTicket(row) : undefined;
  }

  /** Looks up only an open ticket for a channel; closed tickets are ignored. */
  async getActiveTicketByChannel(channelId: string): Promise<Ticket | undefined> {
    const row = this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.channelId, channelId), eq(tickets.status, "open")))
      .get();
    return row ? toTicket(row) : undefined;
  }

  /** Returns all open tickets owned by a member in a guild (for per-user limits). */
  async getActiveTicketsForUser(guildId: string, userId: string): Promise<Ticket[]> {
    const rows = this.db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.guildId, guildId),
          eq(tickets.ownerId, userId),
          eq(tickets.status, "open"),
        ),
      )
      .all();
    return rows.map(toTicket);
  }

  /** Finds any ticket (open or closed) created with the given webhook idempotency key. */
  async getTicketByExternalId(guildId: string, externalId: string): Promise<Ticket | undefined> {
    const row = this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.guildId, guildId), eq(tickets.externalId, externalId)))
      .get();
    return row ? toTicket(row) : undefined;
  }

  /** Lists all open tickets in a guild (used by startup reconciliation and stats). */
  async getActiveTicketsForGuild(guildId: string): Promise<Ticket[]> {
    const rows = this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.guildId, guildId), eq(tickets.status, "open")))
      .all();
    return rows.map(toTicket);
  }

  /** Lists every ticket ever stored for a guild, regardless of status. */
  async getTicketsForGuild(guildId: string): Promise<Ticket[]> {
    const rows = this.db.select().from(tickets).where(eq(tickets.guildId, guildId)).all();
    return rows.map(toTicket);
  }

  /** Inserts a brand-new ticket row. Throws on duplicate primary/unique keys. */
  async addTicket(ticket: Ticket): Promise<void> {
    this.db.insert(tickets).values(toTicketRow(ticket)).run();
  }

  /** Inserts or updates a ticket record, keyed by ticket id. */
  async saveTicket(ticket: Ticket): Promise<void> {
    const row = toTicketRow(ticket);
    this.db
      .insert(tickets)
      .values(row)
      .onConflictDoUpdate({
        target: tickets.id,
        set: {
          guildId: row.guildId,
          channelId: row.channelId,
          messageId: row.messageId,
          ownerId: row.ownerId,
          openedById: row.openedById,
          number: row.number,
          subject: row.subject,
          details: row.details,
          status: row.status,
          claimedBy: row.claimedBy,
          createdAt: row.createdAt,
          closedAt: row.closedAt,
          closedBy: row.closedBy,
          closeReason: row.closeReason,
          source: row.source,
          type: row.type,
          metadata: row.metadata,
          externalId: row.externalId,
        },
      })
      .run();
  }

  /** Deletes a ticket by its application id. */
  async removeTicket(ticketId: string): Promise<void> {
    this.db.delete(tickets).where(eq(tickets.id, ticketId)).run();
  }

  /**
   * Atomically reserves and returns the next sequential ticket number for a
   * server. The transaction inspects both the stored counter and the highest
   * existing ticket number so a stale or reset counter (for example from a
   * re-run legacy import) can never hand out a number that collides with an
   * existing ticket.
   */
  async allocateTicketNumber(guildId: string): Promise<number> {
    const row = this.db.transaction((tx) => {
      const maxTicket = tx
        .select({ value: sql<number>`coalesce(max(${tickets.number}), 0)` })
        .from(tickets)
        .where(eq(tickets.guildId, guildId))
        .get();
      const highestExisting = maxTicket?.value ?? 0;
      return tx
        .insert(guildCounters)
        .values({ guildId, value: highestExisting + 1 })
        .onConflictDoUpdate({
          target: guildCounters.guildId,
          set: {
            value: sql`max(${guildCounters.value}, ${highestExisting}) + 1`,
          },
        })
        .returning({ value: guildCounters.value })
        .get();
    });
    if (!row) {
      throw new Error(`Failed to allocate a ticket number for guild ${guildId}.`);
    }
    return row.value;
  }

  /**
   * Raises a guild's ticket-number counter to at least `minimumValue` without
   * ever lowering an existing value. Used by the legacy JSON importer so
   * re-running it cannot reset numbering backwards.
   */
  async raiseTicketCounter(guildId: string, minimumValue: number): Promise<void> {
    this.db
      .insert(guildCounters)
      .values({ guildId, value: minimumValue })
      .onConflictDoUpdate({
        target: guildCounters.guildId,
        set: { value: sql`max(${guildCounters.value}, ${minimumValue})` },
      })
      .run();
  }

  /**
   * Aggregates ticket stats for one guild in a single query using SQLite's
   * `FILTER (WHERE ...)` clauses. Unclaimed and closed counts are derived from
   * the three raw counts so the database does not need extra scans.
   */
  async getStats(guildId: string): Promise<TicketStats> {
    const row = this.db
      .select({
        total: sql<number>`count(*)`,
        open: sql<number>`count(*) filter (where ${tickets.status} = 'open')`,
        claimed: sql<number>`count(*) filter (where ${tickets.status} = 'open' and ${tickets.claimedBy} is not null)`,
      })
      .from(tickets)
      .where(eq(tickets.guildId, guildId))
      .get();

    const total = row?.total ?? 0;
    const open = row?.open ?? 0;
    const claimed = row?.claimed ?? 0;
    return {
      open,
      claimed,
      unclaimed: open - claimed,
      closed: total - open,
      total,
    };
  }
}
