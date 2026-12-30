import { and, eq, sql } from "drizzle-orm";
import type { AppDatabase } from "./db.js";
import { guildConfigs, guildCounters, tickets } from "./schema.js";
import type { GuildConfig, Ticket, TicketStats } from "./types.js";

type TicketRow = typeof tickets.$inferSelect;
type TicketInsert = typeof tickets.$inferInsert;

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
    externalId: row.externalId,
  };
}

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
    externalId: ticket.externalId ?? null,
  };
}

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
 */
export class TicketStore {
  constructor(private readonly db: AppDatabase) {}

  async getGuildConfig(guildId: string): Promise<GuildConfig | undefined> {
    const row = this.db
      .select()
      .from(guildConfigs)
      .where(eq(guildConfigs.guildId, guildId))
      .get();
    return row ? toGuildConfig(row) : undefined;
  }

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

  async deleteGuildConfig(guildId: string): Promise<void> {
    this.db.delete(guildConfigs).where(eq(guildConfigs.guildId, guildId)).run();
  }

  async getTicketByChannel(channelId: string): Promise<Ticket | undefined> {
    const row = this.db
      .select()
      .from(tickets)
      .where(eq(tickets.channelId, channelId))
      .get();
    return row ? toTicket(row) : undefined;
  }

  async getActiveTicketByChannel(channelId: string): Promise<Ticket | undefined> {
    const row = this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.channelId, channelId), eq(tickets.status, "open")))
      .get();
    return row ? toTicket(row) : undefined;
  }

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

  async getActiveTicketsForGuild(guildId: string): Promise<Ticket[]> {
    const rows = this.db
      .select()
      .from(tickets)
      .where(and(eq(tickets.guildId, guildId), eq(tickets.status, "open")))
      .all();
    return rows.map(toTicket);
  }

  async getTicketsForGuild(guildId: string): Promise<Ticket[]> {
    const rows = this.db.select().from(tickets).where(eq(tickets.guildId, guildId)).all();
    return rows.map(toTicket);
  }

  async addTicket(ticket: Ticket): Promise<void> {
    this.db.insert(tickets).values(toTicketRow(ticket)).run();
  }

  /** Inserts or updates a ticket record. */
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
          externalId: row.externalId,
        },
      })
      .run();
  }

  async removeTicket(ticketId: string): Promise<void> {
    this.db.delete(tickets).where(eq(tickets.id, ticketId)).run();
  }

  /** Atomically reserves and returns the next sequential ticket number for a server. */
  async allocateTicketNumber(guildId: string): Promise<number> {
    const row = this.db
      .insert(guildCounters)
      .values({ guildId, value: 1 })
      .onConflictDoUpdate({
        target: guildCounters.guildId,
        set: { value: sql`${guildCounters.value} + 1` },
      })
      .returning({ value: guildCounters.value })
      .get();
    if (!row) {
      throw new Error(`Failed to allocate a ticket number for guild ${guildId}.`);
    }
    return row.value;
  }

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
