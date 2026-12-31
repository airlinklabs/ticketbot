/**
 * Rename-ticket modal builder and submit handler.
 */
import {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ModalSubmitInteraction,
} from "discord.js";
import { CustomIds, InputIds } from "../constants.js";
import {
  fetchActor,
  getOptionalTextInput,
  type BotContext,
} from "../context.js";
import { UserError } from "../errors.js";
import type { Ticket } from "../types.js";
import { formatTicketNumber } from "../utils.js";

/**
 * Builds the rename modal used by both the ticket Rename button and
 * `/ticket rename` when no name option is provided. The submitted value is
 * passed to TicketService.renameTicket, which sanitizes it into a channel slug.
 */
export function buildRenameModal(ticket: Ticket): ModalBuilder {
  const nameInput = new TextInputBuilder()
    .setCustomId(InputIds.Rename)
    .setLabel("New name (ticket number is kept)")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("e.g. billing-issue")
    .setMinLength(1)
    // Discord channel names are capped at 100 characters; the service further
    // truncates sanitized slugs to 90.
    .setMaxLength(90)
    .setRequired(true);

  return new ModalBuilder()
    .setCustomId(CustomIds.RenameModal)
    .setTitle(`Rename Ticket #${formatTicketNumber(ticket.number)}`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
}

/** Renames the ticket using the name submitted in the modal. */
export async function handleRenameModal(
  interaction: ModalSubmitInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const rawName = getOptionalTextInput(interaction, InputIds.Rename);
  const actor = await fetchActor(interaction.guild, interaction.user.id);
  const channelId = interaction.channelId;
  if (!channelId) {
    throw new UserError("This rename form must be submitted from inside the ticket channel.");
  }

  // Validate before deferring so permission/closed-ticket errors appear clearly.
  await context.service.getClosableTicket(interaction.guild, channelId, actor);

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const result = await context.service.renameTicket(interaction.guild, channelId, actor, rawName);
  await interaction.editReply({
    content: result.changed
      ? `Renamed this ticket to \`${result.name}\`.`
      : `This ticket is already named \`${result.name}\`.`,
  });
}
