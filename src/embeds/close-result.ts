/**
 * Ephemeral summary embed returned after closing a ticket.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";
import type { CloseTicketResult } from "../types.js";
import { formatTicketNumber } from "../utils.js";

/**
 * Builds the ephemeral summary shown in the channel after closing, explaining
 * exactly what happened to the transcript, log post, and channel deletion so
 * staff can tell whether a permission/config issue prevented delivery.
 */
export function buildCloseResultEmbed(result: CloseTicketResult): EmbedBuilder {
  const { ticket } = result;
  const hasTranscript = result.transcriptFileName !== null;

  // Transcript status: filename, or a note that the channel was already gone.
  let transcriptValue = hasTranscript
    ? `\`${result.transcriptFileName}\``
    : "Unavailable — the ticket channel no longer existed.";
  if (hasTranscript && result.transcriptFilePath) {
    transcriptValue += "\nSaved on the bot host as a backup.";
  }

  // Log delivery outcome: posted, failed, or no log channel configured.
  let logValue: string;
  if (result.logDelivered && result.logChannelId) {
    logValue = `Posted to <#${result.logChannelId}>`;
  } else if (result.logChannelId) {
    logValue = `Could not post to <#${result.logChannelId}>. Transcript kept locally.`;
  } else {
    logValue = "No log channel configured. Transcript kept locally.";
  }

  // Channel cleanup outcome: already gone, scheduled deletion, or left in place.
  let channelValue: string;
  if (!result.channelExisted) {
    channelValue = "Channel was already gone";
  } else if (result.deletionScheduled) {
    channelValue = "Deleting in a few seconds";
  } else {
    channelValue = "Left in place (missing Manage Channels permission)";
  }

  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setTitle(`Ticket #${formatTicketNumber(ticket.number)} Closed`)
    .setDescription(
      hasTranscript
        ? "The ticket has been closed and its history has been saved."
        : "The ticket has been closed. No transcript was created because its channel was already gone.",
    )
    .addFields(
      { name: "Transcript", value: transcriptValue, inline: false },
      { name: "Log channel", value: logValue, inline: false },
      { name: "Ticket channel", value: channelValue, inline: false },
      { name: "Messages captured", value: String(result.messageCount), inline: true },
      {
        name: "Closed by",
        value: ticket.closedBy ? `<@${ticket.closedBy}>` : "Unknown",
        inline: true,
      },
    )
    .setTimestamp(new Date(ticket.closedAt ?? Date.now()));
}
