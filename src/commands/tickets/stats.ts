/**
 * `/ticket stats` — display aggregate ticket statistics for the server.
 */
import {
  MessageFlags,
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { fetchActor, type BotContext } from "../../context.js";
import { buildStatsEmbed } from "../../embeds/index.js";
import { UserError } from "../../errors.js";
import { isStaff } from "../../permissions.js";

/** Builds the `/ticket stats` subcommand definition. */
export function statsSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("stats")
    .setDescription("Show ticket statistics for this server");
}

/** Handles `/ticket stats`: returns aggregate counts visible to staff. */
export async function handleStatsCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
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
}
