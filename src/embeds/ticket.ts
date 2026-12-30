/**
 * Ticket embed dispatcher.
 *
 * Each ticket type has its own embed builder; callers always call
 * `buildTicketEmbed(ticket)` and the ticket's `type` selects the layout.
 * Legacy tickets without a type default to the regular support embed.
 */
import type { EmbedBuilder } from "discord.js";
import type { Ticket } from "../types.js";
import { buildSecurityAlertEmbed } from "./security-alert.js";
import { buildRegularTicketEmbed } from "./ticket-regular.js";

/** Builds the main control-message embed appropriate for the ticket's type. */
export function buildTicketEmbed(ticket: Ticket): EmbedBuilder {
  switch (ticket.type ?? "regular") {
    case "security":
      return buildSecurityAlertEmbed(ticket);
    case "regular":
    default:
      return buildRegularTicketEmbed(ticket);
  }
}
