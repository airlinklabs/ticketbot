/**
 * `/ticket claim` — staff claim or unclaim the current ticket.
 */
import {
  MessageFlags,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { defineSubcommand } from "../types.js";
import { fetchActor } from "../../context.js";
import { formatTicketNumber } from "../../utils.js";

/** `/ticket claim` subcommand definition and handler. */
export const subcommand = defineSubcommand({
  order: 50,
  data: new SlashCommandSubcommandBuilder()
    .setName("claim")
    .setDescription("Claim or unclaim the current ticket"),
  async execute(interaction, context) {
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
  },
});
