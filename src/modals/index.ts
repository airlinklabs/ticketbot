/**
 * Modal builders and interaction dispatch.
 *
 * Builders are re-exported for commands and button handlers. Incoming modal
 * submits are normalized (for legacy IDs) and dispatched to the matching
 * submit handler; unknown modals are ignored.
 */
import type { ModalSubmitInteraction } from "discord.js";
import { CustomIds, normalizeCustomId } from "../constants.js";
import type { BotContext } from "../context.js";
import { UserError } from "../errors.js";
import { handleCloseModal } from "./close.js";
import { handleOpenModal } from "./open.js";
import { handleRenameModal } from "./rename.js";

export { buildCloseModal } from "./close.js";
export { buildOpenModal } from "./open.js";
export { buildRenameModal } from "./rename.js";

/** Handler shape for a modal submit routed by its current custom ID. */
type ModalHandler = (
  interaction: ModalSubmitInteraction<"cached">,
  context: BotContext,
) => Promise<void>;

/** Map of current modal custom IDs to their submit handlers. */
const modalHandlers: ReadonlyMap<string, ModalHandler> = new Map([
  [CustomIds.OpenModal, handleOpenModal],
  [CustomIds.CloseModal, handleCloseModal],
  [CustomIds.RenameModal, handleRenameModal],
]);

/** Dispatches any recognized modal submit, normalizing legacy custom IDs. */
export async function handleModalSubmit(
  interaction: ModalSubmitInteraction,
  context: BotContext,
): Promise<void> {
  const customId = normalizeCustomId(interaction.customId);
  const handler = modalHandlers.get(customId);
  if (!handler) return;

  if (!interaction.inCachedGuild()) {
    throw new UserError("Tickets can only be managed inside a server.");
  }

  await handler(interaction, context);
}
