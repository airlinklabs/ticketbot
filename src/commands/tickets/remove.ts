/**
 * `/ticket remove` — revoke an added member's access to the current ticket.
 */
import {
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { defineSubcommand } from "../types.js";
import { fetchActor } from "../../context.js";
import { formatTicketNumber } from "../../utils.js";

/** `/ticket remove` subcommand definition and handler. */
export const subcommand = defineSubcommand({
  order: 70,
  data: new SlashCommandSubcommandBuilder()
    .setName("remove")
    .setDescription("Remove an added member's access to the current ticket")
    .addUserOption((option) =>
      option.setName("user").setDescription("Member to remove").setRequired(true),
    ),
  async execute(interaction, context) {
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
  },
});
