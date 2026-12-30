/**
 * Standard ticket status embed shown on regular support ticket channels.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";
import type { Ticket } from "../types.js";
import { formatTicketNumber, truncateText } from "../utils.js";

/**
 * Builds the main regular-ticket embed shown on the intro/control message.
 * Status text and accent color reflect open/claimed/closed state.
 * For webhook-created tickets the owner is shown as "Opened automatically" to
 * avoid pinging or exposing a specific member as the opener.
 */
export function buildRegularTicketEmbed(ticket: Ticket): EmbedBuilder {
  const status =
    ticket.status === "closed"
      ? "Closed"
      : ticket.claimedBy
        ? "Open · Claimed"
        : "Open · Unclaimed";

  // Webhook tickets are automated; Discord tickets mention their owner.
  const openedByValue =
    ticket.source === "webhook" ? "Opened automatically" : `<@${ticket.ownerId}>`;
  const fields = [
    { name: "Opened by", value: openedByValue, inline: true },
    {
      name: "Claimed by",
      value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : "Unclaimed",
      inline: true,
    },
    { name: "Status", value: status, inline: true },
  ];
  // Only add the on-behalf field when a staff member opened it for someone else.
  if (ticket.openedById && ticket.openedById !== ticket.ownerId) {
    fields.push({
      name: "Opened on behalf by",
      value: `<@${ticket.openedById}>`,
      inline: true,
    });
  }

  return new EmbedBuilder()
    .setColor(
      ticket.status === "closed"
        ? Colors.Neutral
        : ticket.claimedBy
          ? Colors.Warning
          : Colors.Brand,
    )
    .setTitle(
      `Ticket #${formatTicketNumber(ticket.number)} — ${truncateText(ticket.subject, 200)}`,
    )
    .setDescription(ticket.details || "_No additional details were provided._")
    .addFields(...fields)
    .setFooter({ text: `Ticket ID ${ticket.id}` })
    .setTimestamp(new Date(ticket.createdAt));
}
