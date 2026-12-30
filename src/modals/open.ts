/**
 * Open-ticket modal builder and submit handler.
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
import { buildTicketOpenedEmbed } from "../embeds/index.js";

/** Builds the modal shown when a member clicks "Open Ticket". */
export function buildOpenModal(): ModalBuilder {
  // Subject is required and capped by Limits.Subject.
  const subjectInput = new TextInputBuilder()
    .setCustomId(InputIds.Subject)
    .setLabel("Subject")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("Briefly describe your issue")
    .setMinLength(1)
    .setMaxLength(Limits.Subject)
    .setRequired(true);

  // Details are optional; paragraph style gives the user a larger text box.
  const detailsInput = new TextInputBuilder()
    .setCustomId(InputIds.Details)
    .setLabel("Details (optional)")
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder("Share any details that will help us assist you")
    .setMaxLength(Limits.Details)
    .setRequired(false);

  return new ModalBuilder()
    .setCustomId(CustomIds.OpenModal)
    .setTitle("Open a Support Ticket")
    .addComponents(
      // Each text input must sit in its own action row.
      new ActionRowBuilder<TextInputBuilder>().addComponents(subjectInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(detailsInput),
    );
}

/** Creates a ticket owned by the member who submitted the open modal. */
export async function handleOpenModal(
  interaction: ModalSubmitInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const subject = getOptionalTextInput(interaction, InputIds.Subject);
  const details = getOptionalTextInput(interaction, InputIds.Details);
  const actor = await fetchActor(interaction.guild, interaction.user.id);

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const ticket = await context.service.openTicket(interaction.guild, actor, subject, details);
  await interaction.editReply({ embeds: [buildTicketOpenedEmbed(ticket)] });
}
