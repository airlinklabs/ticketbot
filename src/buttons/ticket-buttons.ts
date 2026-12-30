/**
 * Claim/Close/Rename action row attached to ticket control messages.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { CustomIds } from "../constants.js";
import type { Ticket } from "../types.js";

/**
 * Builds Claim/Close/Rename buttons for a ticket. Buttons are disabled once
 * the ticket is closed and the Claim button toggles label/style for claimed state.
 */
export function buildTicketButtons(ticket: Ticket): ActionRowBuilder<ButtonBuilder>[] {
  const closed = ticket.status === "closed";
  const claimed = ticket.claimedBy !== null;

  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CustomIds.ClaimButton)
        .setLabel(claimed ? "Unclaim" : "Claim")
        .setStyle(claimed ? ButtonStyle.Secondary : ButtonStyle.Success)
        .setEmoji(claimed ? "↩️" : "🙋")
        .setDisabled(closed),
      new ButtonBuilder()
        .setCustomId(CustomIds.CloseButton)
        .setLabel("Close Ticket")
        .setStyle(ButtonStyle.Danger)
        .setEmoji("🔒")
        .setDisabled(closed),
      new ButtonBuilder()
        .setCustomId(CustomIds.RenameButton)
        .setLabel("Rename Ticket")
        .setStyle(ButtonStyle.Secondary)
        .setEmoji("✏️")
        .setDisabled(closed),
    ),
  ];
}
