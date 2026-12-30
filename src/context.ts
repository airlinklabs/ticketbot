/**
 * Shared interaction context and small helpers used by commands, buttons,
 * and modals. Keeping these in one module avoids circular imports between the
 * command/modal/button folders.
 */
import type { Guild, GuildMember, ModalSubmitInteraction } from "discord.js";
import { UserError } from "./errors.js";
import type { TicketService } from "./service.js";
import type { TicketStore } from "./store.js";

/** Dependencies injected into every interaction handler. */
export interface BotContext {
  store: TicketStore;
  service: TicketService;
}

/**
 * Fetches the interacting member from the guild.
 * Discord interactions include user data even after a member leaves, so this
 * also guarantees role/permission checks have a live GuildMember to inspect.
 */
export async function fetchActor(guild: Guild, userId: string): Promise<GuildMember> {
  try {
    return await guild.members.fetch(userId);
  } catch {
    throw new UserError("I couldn't verify your membership in this server. Please try again.");
  }
}

/**
 * Reads an optional text input from a modal.
 * Discord throws when a component ID is missing, so expected optional/failed
 * lookups collapse to an empty string instead of aborting the interaction.
 */
export function getOptionalTextInput(interaction: ModalSubmitInteraction, customId: string): string {
  try {
    return interaction.fields.getTextInputValue(customId).trim();
  } catch {
    return "";
  }
}
