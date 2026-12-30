/**
 * Configuration summary embed returned by `/ticket config`.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";
import type { GuildConfig } from "../types.js";

/** Summarizes the saved configuration after `/ticket config`. */
export function buildConfigEmbed(config: GuildConfig, updated: boolean): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setTitle(updated ? "Ticket System Updated" : "Ticket System Configured")
    .addFields(
      { name: "Staff role", value: `<@&${config.staffRoleId}>`, inline: true },
      {
        name: "Ticket category",
        value: config.categoryId ? `<#${config.categoryId}>` : "Not set (server root)",
        inline: true,
      },
      {
        name: "Log channel",
        value: config.logChannelId ? `<#${config.logChannelId}>` : "Not set",
        inline: true,
      },
      {
        name: "Max open tickets per user",
        value: String(config.maxOpenPerUser),
        inline: true,
      },
    )
    .setFooter({ text: "Post the panel with /ticket panel" });
}
