/**
 * Routing and handlers for persistent panel and ticket buttons.
 *
 * Legacy `ticket:*` custom IDs are normalized before switching so old messages
 * keep working; clicking legacy buttons also refreshes the message components
 * to the current IDs.
 */
import type { ButtonInteraction } from "discord.js";
import { CustomIds, normalizeCustomId } from "../constants.js";
import { fetchActor, type BotContext } from "../context.js";
import { buildTicketEmbed } from "../embeds/index.js";
import { UserError } from "../errors.js";
import { buildCloseModal, buildOpenModal, buildRenameModal } from "../modals/index.js";
import { buildPanelRow } from "./panel-row.js";
import { buildTicketButtons } from "./ticket-buttons.js";

/** Handles persistent button clicks on the panel and inside ticket channels. */
export async function handleButtonInteraction(
  interaction: ButtonInteraction,
  context: BotContext,
): Promise<void> {
  // Normalize legacy `ticket:*` IDs to current IDs before routing.
  const customId = normalizeCustomId(interaction.customId);
  const isLegacy = customId !== interaction.customId;

  switch (customId) {
    case CustomIds.OpenButton: {
      // Panel button only opens the form; the modal submit creates the ticket.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be opened inside a server.");
      }
      // Migrate old panel messages to the new button ID when they are clicked.
      if (isLegacy) {
        await interaction.message
          .edit({ components: [buildPanelRow()] })
          .catch((error: unknown) => {
            console.warn("[ticket] Could not migrate a legacy panel message:", error);
          });
      }
      await interaction.showModal(buildOpenModal());
      return;
    }

    case CustomIds.ClaimButton: {
      // Toggle claim state and update the message the button lives on.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be managed inside a server.");
      }

      const actor = await fetchActor(interaction.guild, interaction.user.id);
      const { ticket, unclaiming } = await context.service.claimTicket(
        interaction.guild,
        interaction.channelId,
        actor,
      );

      // Re-rendering with buildTicketButtons also migrates legacy buttons.
      await interaction.update({
        embeds: [buildTicketEmbed(ticket)],
        components: buildTicketButtons(ticket),
        allowedMentions: { parse: [] },
      });

      if (unclaiming) {
        console.log(`[ticket] ${actor.user.tag} unclaimed ${ticket.id}`);
      }
      return;
    }

    case CustomIds.CloseButton: {
      // Validate access before opening the close-reason modal.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be managed inside a server.");
      }

      const actor = await fetchActor(interaction.guild, interaction.user.id);
      const ticket = await context.service.getClosableTicket(
        interaction.guild,
        interaction.channelId,
        actor,
      );
      // Refresh legacy control messages so their buttons get the new IDs.
      if (isLegacy) {
        await context.service.refreshTicketMessage(interaction.guild, ticket);
      }
      await interaction.showModal(buildCloseModal(ticket));
      return;
    }

    case CustomIds.RenameButton: {
      // Validate owner/staff access before opening the rename modal.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be managed inside a server.");
      }

      const actor = await fetchActor(interaction.guild, interaction.user.id);
      const ticket = await context.service.getClosableTicket(
        interaction.guild,
        interaction.channelId,
        actor,
      );
      if (isLegacy) {
        await context.service.refreshTicketMessage(interaction.guild, ticket);
      }
      await interaction.showModal(buildRenameModal(ticket));
      return;
    }

    default:
      // Ignore buttons belonging to other bots/features.
      return;
  }
}
