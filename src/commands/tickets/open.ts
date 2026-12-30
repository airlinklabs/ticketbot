/**
 * `/ticket open` — staff open a ticket on behalf of another member.
 */
import {
  MessageFlags,
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { Limits } from "../../constants.js";
import { fetchActor, type BotContext } from "../../context.js";
import { buildTicketOpenedEmbed } from "../../embeds/index.js";
import { UserError } from "../../errors.js";
import { isTicketType } from "../../ticket-types.js";
import { isStaff } from "../../permissions.js";

/** Builds the `/ticket open` subcommand definition. */
export function openSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("open")
    .setDescription("Open a ticket on behalf of another member (staff only)")
    .addUserOption((option) =>
      option
        .setName("user")
        .setDescription("Member who will own the ticket")
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("subject")
        .setDescription("Ticket subject")
        .setMinLength(1)
        .setMaxLength(Limits.Subject)
        .setRequired(true),
    )
    .addStringOption((option) =>
      option
        .setName("details")
        .setDescription("Optional details for the ticket")
        .setMaxLength(Limits.Details)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("type")
        .setDescription("Ticket type (defaults to Regular Ticket)")
        .addChoices(
          { name: "Regular Ticket", value: "regular" },
          { name: "Security Alert", value: "security" },
        )
        .setRequired(false),
    );
}

/** Handles `/ticket open`: creates a ticket owned by the selected member. */
export async function handleOpenCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const { guild } = interaction;

  // Staff-only: open a ticket owned by another (non-bot) member.
  const actor = await fetchActor(guild, interaction.user.id);
  const config = await context.store.getGuildConfig(guild.id);
  if (!isStaff(actor, config)) {
    throw new UserError("Only support staff can open tickets on behalf of other members.");
  }

  const targetUser = interaction.options.getUser("user", true);
  if (targetUser.bot) {
    throw new UserError("Tickets cannot be opened for bots.");
  }
  const target = await guild.members.fetch(targetUser.id).catch(() => null);
  if (!target) {
    throw new UserError("I couldn't find that member in this server.");
  }

  const subject = interaction.options.getString("subject", true);
  const details = interaction.options.getString("details") ?? "";
  const rawType = interaction.options.getString("type") ?? "regular";
  if (!isTicketType(rawType)) {
    throw new UserError("Unknown ticket type.");
  }

  // Defer because channel creation can take longer than Discord's 3s reply window.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const ticket = await context.service.openTicket(guild, target, subject, details, {
    openedById: actor.id,
    type: rawType,
  });
  await interaction.editReply({
    embeds: [buildTicketOpenedEmbed(ticket, actor.id)],
    allowedMentions: { parse: [] },
  });
}
