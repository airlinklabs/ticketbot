/**
 * Ephemeral error embed for validation failures and unexpected errors.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";

/** Ephemeral error embed shown for validation failures and unexpected errors. */
export function buildErrorEmbed(message: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Danger)
    .setTitle("Unable to Complete That")
    .setDescription(message);
}
