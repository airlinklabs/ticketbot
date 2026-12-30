/**
 * `/ticket claim` — staff claim or unclaim the current ticket.
 */
import {
  MessageFlags,
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { fetchActor, type BotContext } from "../../context.js";
import { formatTicketNumber } from "../../utils.js";

/** Builds the `/ticket claim` subcommand definition. */
export function claimSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("claim")
    .setDescription("Claim or unclaim the current ticket");
}

/** Handles `/ticket claim`: toggles escalation state and refreshes the ticket message. */
export async function handleClaimCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const { guild } = interaction;

  // Staff claim/unclaim toggle, also synced onto the ticket intro message.
  const actor = await fetchActor(guild, interaction.user.id);
  const { ticket, unclaiming } = await context.service.claimTicket(
    guild,
    interaction.channelId,
    actor,
  );
  await context.service.refreshTicketMessage(guild, ticket);

  await interaction.reply({
    content: unclaiming
      ? `You unclaimed ticket #${formatTicketNumber(ticket.number)}.`
      : `You claimed ticket #${formatTicketNumber(ticket.number)}.`,
    flags: MessageFlags.Ephemeral,
  });
}
