/**
 * Action row containing the persistent "Open Ticket" panel button.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { CustomIds } from "../constants.js";

/** Builds the one-button action row attached to the ticket panel. */
export function buildPanelRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      // Stable custom ID lets the button handler route clicks to the open modal.
      .setCustomId(CustomIds.OpenButton)
      .setLabel("Open Ticket")
      .setStyle(ButtonStyle.Primary)
      .setEmoji("🎫"),
  );
}
