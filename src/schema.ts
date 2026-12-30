/**
 * Drizzle SQLite schema for ticket storage.
 *
 * The schema favors simple text columns for Discord snowflakes and ISO-8601
 * timestamps, matching the JSON shapes used throughout the app. SQL migrations
 * generated from this file live in `drizzle/`.
 */
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * One row per configured Discord server.
 * `guildId` is the primary key so each guild has at most one configuration.
 */
export const guildConfigs = sqliteTable("guild_configs", {
  /** Discord guild snowflake. */
  guildId: text("guild_id").primaryKey(),
  /** Staff role allowed to manage tickets. */
  staffRoleId: text("staff_role_id").notNull(),
  /** Optional category parent for new ticket channels. */
  categoryId: text("category_id"),
  /** Optional channel that receives closing logs/transcripts. */
  logChannelId: text("log_channel_id"),
  /** Per-user open ticket cap; defaults to 1 for new rows. */
  maxOpenPerUser: integer("max_open_per_user").notNull().default(1),
});

/**
 * Monotonic ticket-number counters, one row per guild.
 * `TicketStore.allocateTicketNumber` updates this row atomically with an
 * `INSERT ... ON CONFLICT DO UPDATE` so concurrent ticket opens never reuse a
 * number.
 */
export const guildCounters = sqliteTable("guild_counters", {
  /** Discord guild snowflake owning the counter. */
  guildId: text("guild_id").primaryKey(),
  /** Last allocated ticket number; starts at 0 before any tickets. */
  value: integer("value").notNull().default(0),
});

/**
 * Ticket records plus lifecycle metadata.
 *
 * Unique indexes enforce invariants that would be hard to guarantee in
 * application code: one ticket per channel, sequential numbers per guild, and
 * idempotent webhook external IDs per guild. Secondary indexes speed up active
 * ticket lookups and statistics queries.
 */
export const tickets = sqliteTable(
  "tickets",
  {
    /** Stable application ID (`<guildId>-<number>`). */
    id: text("id").primaryKey(),
    /** Guild that owns this ticket. */
    guildId: text("guild_id").notNull(),
    /** Private ticket channel; unique because a channel maps to one ticket. */
    channelId: text("channel_id").notNull(),
    /** Bot intro/control message ID, filled in after sending. */
    messageId: text("message_id"),
    /** Ticket owner / member being supported. */
    ownerId: text("owner_id").notNull(),
    /** Member who opened the ticket when it differs from the owner (on-behalf opens). */
    openedById: text("opened_by_id"),
    /** Sequential per-guild number assigned at creation. */
    number: integer("number").notNull(),
    /** Short ticket subject. */
    subject: text("subject").notNull(),
    /** Optional details body. */
    details: text("details").notNull(),
    /** Current state: "open" or "closed". */
    status: text("status", { enum: ["open", "closed"] }).notNull(),
    /** Staff member currently assigned, if any. */
    claimedBy: text("claimed_by"),
    /** ISO-8601 creation time. */
    createdAt: text("created_at").notNull(),
    /** ISO-8601 close time, null while open. */
    closedAt: text("closed_at"),
    /** Discord user ID that closed the ticket; null for automatic cleanup. */
    closedBy: text("closed_by"),
    /** Optional close reason. */
    closeReason: text("close_reason"),
    /** Origin of the ticket; defaults to "discord" for legacy rows. */
    source: text("source", { enum: ["discord", "webhook"] }).notNull().default("discord"),
    /** Ticket category; selects which ticket embed is rendered. */
    type: text("type", { enum: ["regular", "security"] }).notNull().default("regular"),
    /** JSON-encoded type-specific metadata (for example radar alert details). */
    metadata: text("metadata"),
    /** Caller-supplied webhook idempotency key. */
    externalId: text("external_id"),
  },
  (table) => [
    // Database-level uniqueness guards for ticket lookups and allocations.
    uniqueIndex("tickets_channel_id_idx").on(table.channelId),
    uniqueIndex("tickets_guild_number_idx").on(table.guildId, table.number),
    uniqueIndex("tickets_guild_external_id_idx").on(table.guildId, table.externalId),
    // Query paths used by reconciliation and per-owner limit checks.
    index("tickets_guild_status_idx").on(table.guildId, table.status),
    index("tickets_guild_owner_status_idx").on(table.guildId, table.ownerId, table.status),
  ],
);
