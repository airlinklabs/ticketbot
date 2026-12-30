/**
 * Top-level Discord interaction routing.
 *
 * Slash commands are delegated to `commands/`, buttons to `buttons/`, and
 * modals to `modals/`. This module only routes by interaction type and
 * provides the shared error-response boundary used by `index.ts`.
 */
import {
  MessageFlags,
  type BaseInteraction,
} from "discord.js";
import { handleButtonInteraction } from "./buttons/index.js";
import { handleTicketCommand } from "./commands/tickets/index.js";
import type { BotContext } from "./context.js";
import { buildErrorEmbed } from "./embeds/index.js";
import { UserError } from "./errors.js";
import { handleModalSubmit } from "./modals/index.js";

export type { BotContext } from "./context.js";

/** Top-level interaction dispatcher used by the client's InteractionCreate event. */
export async function handleInteraction(
  interaction: BaseInteraction,
  context: BotContext,
): Promise<void> {
  // Slash commands (currently only /ticket).
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === "ticket") {
      await handleTicketCommand(interaction, context);
    }
    return;
  }

  // Persistent ticket panel and ticket-control buttons.
  if (interaction.isButton()) {
    await handleButtonInteraction(interaction, context);
    return;
  }

  // Open/close/rename modals; unknown modals are ignored by the modal router.
  if (interaction.isModalSubmit()) {
    await handleModalSubmit(interaction, context);
  }
}

/**
 * Sends a user-safe error response for any interaction that failed. Unexpected
 * errors are logged in full but never exposed to Discord users.
 */
export async function respondWithError(interaction: BaseInteraction, error: unknown): Promise<void> {
  // Only expected UserErrors are safe to show verbatim; log everything else.
  if (!(error instanceof UserError)) {
    console.error("[ticket] Unexpected interaction error:", error);
  }

  // Some interactions (for example autocomplete) cannot receive a response.
  if (!interaction.isRepliable()) return;

  const message =
    error instanceof UserError
      ? error.message
      : "Something went wrong while processing that. Please try again in a moment.";
  const payload = {
    embeds: [buildErrorEmbed(message)],
    flags: MessageFlags.Ephemeral,
  } as const;

  try {
    // Choose the correct acknowledgement method based on current reply state:
    // deferred buttons already consumed the original message, so follow up;
    // deferred slash commands/modals can edit their placeholder reply.
    if (interaction.deferred) {
      if (interaction.isButton() || interaction.isAnySelectMenu()) {
        await interaction.followUp(payload);
      } else {
        await interaction.editReply({ embeds: payload.embeds });
      }
    } else if (interaction.replied) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  } catch (responseError) {
    // Never let a failed error reply crash the process/interaction loop.
    console.error("[ticket] Failed to send an error response to Discord:", responseError);
  }
}
