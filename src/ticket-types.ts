/**
 * Ticket type helpers shared by commands, webhooks, and embed builders.
 *
 * Adding a new ticket type means adding it to `TICKET_TYPES` in `types.ts`,
 * adding a label here, and dispatching to its embed builder in
 * `embeds/ticket.ts`.
 */
import { TICKET_TYPES, type TicketType } from "./types.js";

/** Human-readable labels used in command options and embeds. */
const TICKET_TYPE_LABELS: Record<TicketType, string> = {
  regular: "Regular Ticket",
  security: "Security Alert",
};

/** Narrows an arbitrary value (for example JSON input) to a known ticket type. */
export function isTicketType(value: unknown): value is TicketType {
  return typeof value === "string" && (TICKET_TYPES as readonly string[]).includes(value);
}

/** Returns the display label for a ticket type, defaulting legacy values to regular. */
export function ticketTypeLabel(type: TicketType | undefined): string {
  return TICKET_TYPE_LABELS[type ?? "regular"];
}
