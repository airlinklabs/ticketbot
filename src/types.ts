/**
 * Shared domain types used by services, storage, UI builders, and webhooks.
 *
 * These interfaces describe the application's own data model rather than
 * Discord.js objects. Keeping them free of Discord runtime classes makes the
 * store and transcript layers easy to test without a gateway connection.
 */

/** Fallback open-ticket limit when a server has not configured one. */
export const DEFAULT_MAX_OPEN_PER_USER = 1;

/**
 * Per-server ticket configuration saved in `guild_configs`.
 * Optional channel/role bindings are stored as Discord IDs or `null` when unset.
 */
export interface GuildConfig {
  /** Role whose holders can view, claim, and manage ticket channels. */
  staffRoleId: string;
  /** Category that new ticket channels are created under, or null for server root. */
  categoryId: string | null;
  /** Channel that receives close logs/transcripts, or null when disabled. */
  logChannelId: string | null;
  /** Maximum simultaneously open tickets owned by one member. */
  maxOpenPerUser: number;
}

/** Lifecycle states persisted for a ticket. */
export type TicketStatus = "open" | "closed";

/** Where a ticket originated: a member interaction or an external webhook. */
export type TicketSource = "discord" | "webhook";

/**
 * Supported ticket categories. Each type renders with its own ticket embed so
 * regular support requests and radar security alerts look distinct.
 */
export const TICKET_TYPES = ["regular", "security"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

/**
 * Optional type-specific fields attached to a ticket (for example structured
 * radar alert details). Stored as JSON in SQLite and rendered only by the
 * embed for that ticket type.
 */
export interface TicketMetadata {
  /** Alert severity such as `critical`, `high`, `medium`, or `low`. */
  severity?: string | null;
  /** Server/host the alert refers to. */
  server?: string | null;
  /** Number of findings included in the alert, as display text. */
  findingCount?: string | null;
  /** Safe http(s) link back to the radar/panel finding. */
  url?: string | null;
  /** Clean alert body used as the embed description. */
  body?: string | null;
}

/** Complete ticket record persisted in SQLite. */
export interface Ticket {
  /** Stable id in the form `<guildId>-<number>`. */
  id: string;
  /** Discord server that owns the ticket. */
  guildId: string;
  /** Private text channel created for the conversation. */
  channelId: string;
  /** The bot's intro/control message inside the ticket channel, if known. */
  messageId: string | null;
  /** Member who owns/accesses the ticket; used for limits and permissions. */
  ownerId: string;
  /** Member who opened the ticket on behalf of the owner, if different. */
  openedById?: string | null;
  /** Sequential per-guild ticket number shown to users. */
  number: number;
  /** Short summary supplied at creation time. */
  subject: string;
  /** Optional longer description, escaped when rendered. */
  details: string;
  /** Current open/closed state. */
  status: TicketStatus;
  /** Staff member currently handling the ticket, or null when unclaimed. */
  claimedBy: string | null;
  /** ISO-8601 creation timestamp. */
  createdAt: string;
  /** ISO-8601 close timestamp, or null while still open. */
  closedAt: string | null;
  /** Discord user ID that closed the ticket, or null for automatic cleanup. */
  closedBy: string | null;
  /** Optional reason captured during close, or null when omitted. */
  closeReason: string | null;
  /** Optional for backwards compatibility with data written before webhooks. */
  source?: TicketSource;
  /** Ticket category; legacy rows without a type are treated as "regular". */
  type?: TicketType;
  /** Optional structured fields rendered by type-specific embeds. */
  metadata?: TicketMetadata | null;
  /** Caller-provided idempotency key for webhook-created tickets. */
  externalId?: string | null;
}

/** Options that customize how `TicketService.openTicket` behaves. */
export interface OpenTicketOptions {
  /** When false, webhook tickets bypass the per-user open-ticket limit. */
  enforceUserLimit?: boolean;
  /** Marks whether the ticket came from Discord or an external webhook. */
  source?: TicketSource;
  /** Idempotency key used to return an existing ticket for duplicate events. */
  externalId?: string | null;
  /** Staff member opening the ticket for another user. */
  openedById?: string | null;
  /** Ticket category; defaults to "regular". */
  type?: TicketType;
  /** Structured metadata used by type-specific embeds (radar alerts, etc.). */
  metadata?: TicketMetadata | null;
}

/** Aggregated counters displayed by `/ticket stats`. */
export interface TicketStats {
  /** Tickets currently open (claimed + unclaimed). */
  open: number;
  /** Open tickets assigned to a staff member. */
  claimed: number;
  /** Open tickets with no assignee. */
  unclaimed: number;
  /** Tickets that have been closed. */
  closed: number;
  /** All tickets ever recorded for the guild. */
  total: number;
}

/**
 * Result of closing a ticket, including transcript/log/channel outcomes.
 * Returned to interaction handlers so the confirmation embed can explain
 * exactly what succeeded (for example if log delivery failed).
 */
export interface CloseTicketResult {
  /** Ticket record after state updates. */
  ticket: Ticket;
  /** Generated transcript filename, or null if the channel was already gone. */
  transcriptFileName: string | null;
  /** Local fallback path on the bot host, or null when saving failed/skipped. */
  transcriptFilePath: string | null;
  /** Number of messages included in the transcript. */
  messageCount: number;
  /** Whether the transcript was posted to the configured log channel. */
  logDelivered: boolean;
  /** Configured log channel ID, if any. */
  logChannelId: string | null;
  /** Whether the ticket channel still existed at close time. */
  channelExisted: boolean;
  /** Whether a delayed channel deletion was scheduled. */
  deletionScheduled: boolean;
}
