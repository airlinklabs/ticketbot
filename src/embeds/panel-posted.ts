/**
 * Confirmation embed shown after posting the persistent ticket panel.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";

/** Confirms where the persistent ticket panel was posted. */
export function buildPanelPostedEmbed(channelId: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setDescription(`The ticket panel has been posted in <#${channelId}>.`);
}
