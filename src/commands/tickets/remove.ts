/**
 * `/ticket remove` — revoke an added member's access to the current ticket.
 */
import {
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { fetchActor, type BotContext } from "../../context.js";
import { formatTicketNumber } from "../../utils.js";

/** Builds the `/ticket remove` subcommand definition. */
export function removeSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("remove")
    .setDescription("Remove an added member's access to the current ticket")
    .addUserOption((option) =>
      option.setName("user").setDescription("Member to remove").setRequired(true),
    );
}

/** Handles `/ticket remove`: removes a participant's channel access. */
export async function handleRemoveCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const { guild } = interaction;

  // Revoke a previously added member's access to the ticket channel.
  const actor = await fetchActor(guild, interaction.user.id);
  const targetUser = interaction.options.getUser("user", true);
  const ticket = await context.service.removeParticipant(
    guild,
    interaction.channelId,
    actor,
    targetUser.id,
  );

  await interaction.reply({
    content: `Removed <@${targetUser.id}> from ticket #${formatTicketNumber(ticket.number)}.`,
    allowedMentions: { parse: [] },
  });
}
