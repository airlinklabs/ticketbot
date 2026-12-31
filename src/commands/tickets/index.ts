/**
 * `/ticket` slash command definition and command router.
 *
 * Each subcommand's definition and handler lives in its own file in this
 * directory. This index composes them into a single SlashCommandBuilder that is
 * the source of truth for deployment (deployer.ts), and dispatches incoming
 * `/ticket` interactions to the matching subcommand handler.
 */
import {
  ApplicationIntegrationType,
  InteractionContextType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BotContext } from "../../context.js";
import type { BotCommand } from "../types.js";
import { UserError } from "../../errors.js";
import { addSubcommand, handleAddCommand } from "./add.js";
import { claimSubcommand, handleClaimCommand } from "./claim.js";
import { closeSubcommand, handleCloseCommand } from "./close.js";
import { configSubcommand, handleConfigCommand } from "./config.js";
import { handleOpenCommand, openSubcommand } from "./open.js";
import { handleReassignCommand, reassignSubcommand } from "./reassign.js";
import { handlePanelCommand, panelSubcommand } from "./panel.js";
import { handleRemoveCommand, removeSubcommand } from "./remove.js";
import { handleRenameCommand, renameSubcommand } from "./rename.js";
import { handleStatsCommand, statsSubcommand } from "./stats.js";

/** Complete `/ticket` command definition sent to Discord by the deployer. */
export const ticketCommand = new SlashCommandBuilder()
  .setName("ticket")
  .setDescription("Open, manage, and configure support tickets")
  // Guild-only context and guild-install integration: ticket channels require a server.
  .setContexts(InteractionContextType.Guild)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  .addSubcommand(openSubcommand())
  .addSubcommand(panelSubcommand())
  .addSubcommand(configSubcommand())
  .addSubcommand(closeSubcommand())
  .addSubcommand(claimSubcommand())
  .addSubcommand(addSubcommand())
  .addSubcommand(removeSubcommand())
  .addSubcommand(reassignSubcommand())
  .addSubcommand(renameSubcommand())
  .addSubcommand(statsSubcommand());

/** Handles every `/ticket` subcommand, routing to its corresponding handler. */
export async function handleTicketCommand(
  interaction: ChatInputCommandInteraction,
  context: BotContext,
): Promise<void> {
  // All ticket features rely on server channels/roles, so reject DMs.
  if (!interaction.inCachedGuild()) {
    throw new UserError("The `/ticket` command can only be used inside a server.");
  }

  const subcommand = interaction.options.getSubcommand(true);
  switch (subcommand) {
    case "open":
      await handleOpenCommand(interaction, context);
      return;
    case "panel":
      await handlePanelCommand(interaction, context);
      return;
    case "config":
      await handleConfigCommand(interaction, context);
      return;
    case "close":
      await handleCloseCommand(interaction, context);
      return;
    case "claim":
      await handleClaimCommand(interaction, context);
      return;
    case "add":
      await handleAddCommand(interaction, context);
      return;
    case "remove":
      await handleRemoveCommand(interaction, context);
      return;
    case "reassign":
      await handleReassignCommand(interaction, context);
      return;
    case "rename":
      await handleRenameCommand(interaction, context);
      return;
    case "stats":
      await handleStatsCommand(interaction, context);
      return;
    default:
      throw new Error(`Unknown /ticket subcommand: ${subcommand}`);
  }
}

/**
 * Command-module export consumed by the auto-discovering command registry in
 * `src/commands/index.ts`.
 */
export const ticketBotCommand: BotCommand = {
  data: ticketCommand,
  execute: handleTicketCommand,
};

export default ticketBotCommand;
