/**
 * `/ticket stats` — display aggregate ticket statistics for the server.
 */
import {
  MessageFlags,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { defineSubcommand } from "../types.js";
import { fetchActor } from "../../context.js";
import { buildStatsEmbed } from "../../embeds/index.js";
import { UserError } from "../../errors.js";
import { isStaff } from "../../permissions.js";

/** `/ticket stats` subcommand definition and handler. */
export const subcommand = defineSubcommand({
  order: 100,
  data: new SlashCommandSubcommandBuilder()
    .setName("stats")
    .setDescription("Show ticket statistics for this server"),
  async execute(interaction, context) {
    const { guild } = interaction;

    // Staff-only aggregate ticket counts for the server.
    const actor = await fetchActor(guild, interaction.user.id);
    const config = await context.store.getGuildConfig(guild.id);
    if (!isStaff(actor, config)) {
      throw new UserError("Only support staff or server managers can view ticket statistics.");
    }

    await interaction.reply({
      embeds: [buildStatsEmbed(await context.store.getStats(guild.id))],
      flags: MessageFlags.Ephemeral,
    });
  },
});
