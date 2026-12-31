/**
 * `/ticket reassign` — transfer ownership of an open ticket to another member.
 *
 * Useful for tickets opened by staff before the on-behalf flow existed, or to
 * correct the owner on an existing ticket.
 */
import {
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { fetchActor, type BotContext } from "../../context.js";
import { UserError } from "../../errors.js";
import { formatTicketNumber } from "../../utils.js";

/** Builds the `/ticket reassign` subcommand definition. */
export function reassignSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("reassign")
    .setDescription("Transfer ownership of the current ticket to another member")
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("Member who should own this ticket")
        .setRequired(true),
    );
}

/** Handles `/ticket reassign`: updates ownership, channel access, and embed. */
export async function handleReassignCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const { guild } = interaction;

  // Staff-only: lookup the acting member and resolve the new owner.
  const actor = await fetchActor(guild, interaction.user.id);
  const targetUser = interaction.options.getUser("user", true);
  if (targetUser.bot) {
    throw new UserError("Tickets cannot be assigned to bots.");
  }
  const target = await guild.members.fetch(targetUser.id).catch(() => null);
  if (!target) {
    throw new UserError("I couldn't find that member in this server.");
  }

  const { ticket, previousOwnerId } = await context.service.reassignTicket(
    guild,
    interaction.channelId,
    actor,
    target,
  );

  // Refresh the control message so the new owner/on-behalf fields are shown.
  await context.service.refreshTicketMessage(guild, ticket);

  await interaction.reply({
    content: `Ticket #${formatTicketNumber(ticket.number)} reassigned from <@${previousOwnerId}> to ${target}.`,
    // Ping only the new owner; avoids accidentally notifying everyone else.
    allowedMentions: { users: [target.id] },
  });
}
