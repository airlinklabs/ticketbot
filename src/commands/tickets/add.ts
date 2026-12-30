/**
 * `/ticket add` — grant another member access to the current ticket channel.
 */
import {
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { fetchActor, type BotContext } from "../../context.js";
import { UserError } from "../../errors.js";
import { formatTicketNumber } from "../../utils.js";

/** Builds the `/ticket add` subcommand definition. */
export function addSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("add")
    .setDescription("Give another member access to the current ticket")
    .addUserOption((option) =>
      option.setName("user").setDescription("Member to add").setRequired(true),
    );
}

/** Handles `/ticket add`: adds a participant and mentions only that member. */
export async function handleAddCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const { guild } = interaction;

  // Grant another member explicit overwrite access to the ticket channel.
  const actor = await fetchActor(guild, interaction.user.id);
  const targetUser = interaction.options.getUser("user", true);
  const target = await guild.members.fetch(targetUser.id).catch(() => null);
  if (!target) {
    throw new UserError("I couldn't find that member in this server.");
  }

  const ticket = await context.service.addParticipant(guild, interaction.channelId, actor, target);
  await interaction.reply({
    content: `${target} was added to ticket #${formatTicketNumber(ticket.number)} by ${actor}.`,
    // Only the added member is pinged; prevents accidental @everyone mentions.
    allowedMentions: { users: [target.id] },
  });
}
