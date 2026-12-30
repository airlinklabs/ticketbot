/**
 * `/ticket close` — close the current ticket and save a transcript.
 */
import {
  MessageFlags,
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { Limits } from "../../constants.js";
import { fetchActor, type BotContext } from "../../context.js";
import { buildCloseResultEmbed } from "../../embeds/index.js";

/** Builds the `/ticket close` subcommand definition. */
export function closeSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("close")
    .setDescription("Close the current ticket and save a transcript")
    .addStringOption((option) =>
      option
        .setName("reason")
        .setDescription("Reason shown in the transcript and log")
        .setMaxLength(Limits.CloseReason)
        .setRequired(false),
    );
}

/** Handles `/ticket close`: validates access, closes the channel, reports outcomes. */
export async function handleCloseCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const { guild } = interaction;

  // Close the ticket in the current channel (owner or staff).
  const actor = await fetchActor(guild, interaction.user.id);
  const reason = interaction.options.getString("reason") ?? "";

  // Check access before deferring so non-members of the ticket get a clear error.
  await context.service.getClosableTicket(guild, interaction.channelId, actor);

  // Transcript capture and deletion scheduling can take a few seconds.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await context.service.closeTicket(guild, interaction.channelId, actor, reason);
  await interaction.editReply({ embeds: [buildCloseResultEmbed(result)] });
}
