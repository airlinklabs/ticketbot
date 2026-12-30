/**
 * Ticket statistics embed returned by `/ticket stats`.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";
import type { TicketStats } from "../types.js";

/** Displays aggregate ticket counts returned by `TicketStore.getStats`. */
export function buildStatsEmbed(stats: TicketStats): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Brand)
    .setTitle("Ticket Statistics")
    .addFields(
      { name: "Open tickets", value: String(stats.open), inline: true },
      { name: "Claimed", value: String(stats.claimed), inline: true },
      { name: "Unclaimed", value: String(stats.unclaimed), inline: true },
      { name: "Closed tickets", value: String(stats.closed), inline: true },
      { name: "Total tickets", value: String(stats.total), inline: true },
    );
}
