/**
 * Ephemeral confirmation embed returned when a ticket is opened.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";
import type { Ticket } from "../types.js";
import { formatTicketNumber } from "../utils.js";

/**
 * Builds the ephemeral confirmation shown to whoever opened a ticket.
 * When opened on behalf of another member, the wording links to that owner
 * and explains how staff can claim it; otherwise it addresses the owner.
 */
export function buildTicketOpenedEmbed(ticket: Ticket, forUserId?: string): EmbedBuilder {
  const description =
    forUserId && forUserId !== ticket.ownerId
      ? `Ticket #${formatTicketNumber(ticket.number)} for <@${ticket.ownerId}> is ready: <#${ticket.channelId}>\n\nUse \`/ticket claim\` inside the channel to take it.`
      : `Your private ticket channel is ready: <#${ticket.channelId}>\n\nOur support team has been notified. Use \`/ticket close\` inside the channel whenever you're done.`;
  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setTitle("Ticket Opened")
    .setDescription(description);
}
