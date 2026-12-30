/**
 * Close-ticket modal builder and submit handler.
 */
import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ModalSubmitInteraction,
} from "discord.js";
import { CustomIds, InputIds, Limits } from "../constants.js";
import {
  fetchActor,
  getOptionalTextInput,
  type BotContext,
} from "../context.js";
import { buildCloseResultEmbed } from "../embeds/index.js";
import { UserError } from "../errors.js";
import type { Ticket } from "../types.js";
import { formatTicketNumber } from "../utils.js";

/** Builds the close confirmation modal, including the ticket number in its title. */
export function buildCloseModal(ticket: Ticket): ModalBuilder {
  const reasonInput = new TextInputBuilder()
    .setCustomId(InputIds.CloseReason)
    .setLabel("Reason for closing (optional)")
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder("Let the ticket owner know why this ticket is being closed")
    .setMaxLength(Limits.CloseReason)
    .setRequired(false);

  return new ModalBuilder()
    .setCustomId(CustomIds.CloseModal)
    .setTitle(`Close Ticket #${formatTicketNumber(ticket.number)}`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput));
}

/** Closes the ticket for the channel the modal was opened from. */
export async function handleCloseModal(
  interaction: ModalSubmitInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const reason = getOptionalTextInput(interaction, InputIds.CloseReason);
  const actor = await fetchActor(interaction.guild, interaction.user.id);
  const channelId = interaction.channelId;
  if (!channelId) {
    throw new UserError("This ticket close form must be submitted from inside the ticket channel.");
  }

  // Validate before deferring. The service re-checks inside closeTicket in case
  // the ticket changes state while Discord delivers the interaction.
  await context.service.getClosableTicket(interaction.guild, channelId, actor);

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await context.service.closeTicket(interaction.guild, channelId, actor, reason);
  await interaction.editReply({ embeds: [buildCloseResultEmbed(result)] });
}
