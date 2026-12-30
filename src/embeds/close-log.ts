/**
 * Log embed posted to the configured log channel when a ticket closes.
 */
import { EmbedBuilder, type GuildMember } from "discord.js";
import { Colors } from "../constants.js";
import type { Ticket } from "../types.js";
import { formatTicketNumber, truncateText } from "../utils.js";

/**
 * Builds the log embed posted to the configured log channel when a ticket
 * closes. Includes ticket metadata, closer details, message count, and the
 * transcript filename for server-side record keeping.
 */
export function buildCloseLogEmbed(
  ticket: Ticket,
  closedBy: GuildMember,
  info: { messageCount: number; transcriptFileName: string | null },
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Danger)
    .setTitle("Ticket Closed")
    .addFields(
      {
        name: "Ticket",
        value: `#${formatTicketNumber(ticket.number)} — ${truncateText(ticket.subject, 200)}`,
        inline: false,
      },
      {
        name: "Opened by",
        // Match the ticket embed: webhook-created tickets are automated.
        value: ticket.source === "webhook" ? "Opened automatically" : `<@${ticket.ownerId}>`,
        inline: true,
      },
      {
        name: "Claimed by",
        value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : "Unclaimed",
        inline: true,
      },
      {
        name: "Closed by",
        value: `<@${closedBy.id}> (${closedBy.user.username})`,
        inline: true,
      },
      {
        name: "Reason",
        value: ticket.closeReason ? truncateText(ticket.closeReason, 1000) : "No reason provided",
        inline: false,
      },
      { name: "Messages", value: String(info.messageCount), inline: true },
      {
        name: "Transcript",
        value: info.transcriptFileName
          ? `\`${info.transcriptFileName}\``
          : "Unavailable",
        inline: true,
      },
    )
    .setFooter({ text: `Ticket ID ${ticket.id}` })
    .setTimestamp(new Date(ticket.closedAt ?? Date.now()));
}
