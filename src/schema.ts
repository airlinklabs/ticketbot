import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const guildConfigs = sqliteTable("guild_configs", {
  guildId: text("guild_id").primaryKey(),
  staffRoleId: text("staff_role_id").notNull(),
  categoryId: text("category_id"),
  logChannelId: text("log_channel_id"),
  maxOpenPerUser: integer("max_open_per_user").notNull().default(1),
});

export const guildCounters = sqliteTable("guild_counters", {
  guildId: text("guild_id").primaryKey(),
  value: integer("value").notNull().default(0),
});

export const tickets = sqliteTable(
  "tickets",
  {
    id: text("id").primaryKey(),
    guildId: text("guild_id").notNull(),
    channelId: text("channel_id").notNull(),
    messageId: text("message_id"),
    ownerId: text("owner_id").notNull(),
    /** Member who opened the ticket when it differs from the owner (on-behalf opens). */
    openedById: text("opened_by_id"),
    number: integer("number").notNull(),
    subject: text("subject").notNull(),
    details: text("details").notNull(),
    status: text("status", { enum: ["open", "closed"] }).notNull(),
    claimedBy: text("claimed_by"),
    createdAt: text("created_at").notNull(),
    closedAt: text("closed_at"),
    closedBy: text("closed_by"),
    closeReason: text("close_reason"),
    source: text("source", { enum: ["discord", "webhook"] }).notNull().default("discord"),
    externalId: text("external_id"),
  },
  (table) => [
    uniqueIndex("tickets_channel_id_idx").on(table.channelId),
    uniqueIndex("tickets_guild_number_idx").on(table.guildId, table.number),
    uniqueIndex("tickets_guild_external_id_idx").on(table.guildId, table.externalId),
    index("tickets_guild_status_idx").on(table.guildId, table.status),
    index("tickets_guild_owner_status_idx").on(table.guildId, table.ownerId, table.status),
  ],
);
