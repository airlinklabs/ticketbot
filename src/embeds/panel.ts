/**
 * Panel embed shown publicly in the ticket panel channel.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";

// Defaults used when /ticket panel is posted without custom text.
const DEFAULT_PANEL_TITLE = "Support Tickets";
const DEFAULT_PANEL_DESCRIPTION =
  "Need help? Click **Open Ticket** below and tell us what you need.\n\nA private channel will be created where you can talk with our support team.";

/** Builds the public panel embed shown in the configured ticket channel. */
export function buildPanelEmbed(
  title?: string | null,
  description?: string | null,
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Brand)
    .setTitle(title?.trim() || DEFAULT_PANEL_TITLE)
    .setDescription(description?.trim() || DEFAULT_PANEL_DESCRIPTION);
}
