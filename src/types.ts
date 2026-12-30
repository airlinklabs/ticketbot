export const DEFAULT_MAX_OPEN_PER_USER = 1;

export interface GuildConfig {
  staffRoleId: string;
  categoryId: string | null;
  logChannelId: string | null;
  maxOpenPerUser: number;
}

export type TicketStatus = "open" | "closed";
export type TicketSource = "discord" | "webhook";

export interface Ticket {
  id: string;
  guildId: string;
  channelId: string;
  /** The bot's intro/control message inside the ticket channel, if known. */
  messageId: string | null;
  ownerId: string;
  /** Member who opened the ticket on behalf of the owner, if different. */
  openedById?: string | null;
  number: number;
  subject: string;
  details: string;
  status: TicketStatus;
  claimedBy: string | null;
  createdAt: string;
  closedAt: string | null;
  closedBy: string | null;
  closeReason: string | null;
  /** Optional for backwards compatibility with data written before webhooks. */
  source?: TicketSource;
  /** Caller-provided idempotency key for webhook-created tickets. */
  externalId?: string | null;
}

export interface OpenTicketOptions {
  /** When false, webhook tickets bypass the per-user open-ticket limit. */
  enforceUserLimit?: boolean;
  source?: TicketSource;
  externalId?: string | null;
  /** Staff member opening the ticket for another user. */
  openedById?: string | null;
}

export interface TicketStats {
  open: number;
  claimed: number;
  unclaimed: number;
  closed: number;
  total: number;
}

export interface CloseTicketResult {
  ticket: Ticket;
  transcriptFileName: string | null;
  transcriptFilePath: string | null;
  messageCount: number;
  logDelivered: boolean;
  logChannelId: string | null;
  channelExisted: boolean;
  deletionScheduled: boolean;
}
