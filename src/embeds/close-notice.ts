/**
 * Notice embed posted inside a ticket channel when it is closed.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";
import type { Ticket } from "../types.js";
import { formatTicketNumber, truncateText } from "../utils.js";

/**
 * Builds the notice posted inside the ticket channel before it is deleted.
 * The closing text explains whether the channel will be removed or left behind
 * when the bot lacks Manage Channels permission.
 */
export function buildCloseNoticeEmbed(
  ticket: Ticket,
  closedById: string,
  reason: string | null,
  willDelete: boolean,
): EmbedBuilder {
  const lines = [`This ticket has been closed by <@${closedById}>.`];
  if (reason) lines.push(`**Reason:** ${truncateText(reason, 500)}`);
  lines.push(
    willDelete
      ? "\nA transcript has been saved. This channel will be deleted in a few seconds."
      : "\nA transcript has been saved. I don't have permission to delete this channel, so it has been left in place.",
  );

  return new EmbedBuilder()
    .setColor(Colors.Neutral)
    .setTitle(`Ticket #${formatTicketNumber(ticket.number)} Closed`)
    .setDescription(lines.join("\n"))
    .setFooter({ text: `Ticket ID ${ticket.id}` });
}
