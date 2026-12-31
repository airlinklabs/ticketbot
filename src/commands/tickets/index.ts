/**
 * `/ticket` slash command definition and subcommand router.
 *
 * Each `/ticket` subcommand lives in its own module in this directory and
 * exports a `BotSubcommand` as the named `subcommand` export. This index
 * auto-discovers those modules, composes them into a single
 * SlashCommandBuilder for deployment (deployer.ts), and dispatches incoming
 * `/ticket` interactions to the matching subcommand module.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ApplicationIntegrationType,
  InteractionContextType,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from "discord.js";
import type { BotContext } from "../../context.js";
import { UserError } from "../../errors.js";
import { loadSubcommandsFromDirectory } from "../index.js";
import { defineCommand, type BotCommand } from "../types.js";

/** Directory containing the `/ticket` subcommand modules. */
const ticketsDirectory = path.dirname(fileURLToPath(import.meta.url));

// Discover every module in this folder that exports `subcommand`, ordered by
// each module's optional `order` field and then by name. Skip this index file
// so the parent command never tries to import itself while it is evaluating.
const subcommands = await loadSubcommandsFromDirectory(ticketsDirectory, undefined, {
  exclude: [fileURLToPath(import.meta.url)],
});

/** Complete `/ticket` command definition sent to Discord by the deployer. */
export const ticketCommand = new SlashCommandBuilder()
  .setName("ticket")
  .setDescription("Open, manage, and configure support tickets")
  // Guild-only context and guild-install integration: ticket channels require a server.
  .setContexts(InteractionContextType.Guild)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall);

for (const subcommand of subcommands.values()) {
  ticketCommand.addSubcommand(subcommand.data);
}

/** Handles every `/ticket` subcommand, routing to its discovered module. */
export async function handleTicketCommand(
  interaction: ChatInputCommandInteraction,
  context: BotContext,
): Promise<void> {
  // All ticket features rely on server channels/roles, so reject DMs.
  if (!interaction.inCachedGuild()) {
    throw new UserError("The `/ticket` command can only be used inside a server.");
  }

  const subcommandName = interaction.options.getSubcommand(true);
  const subcommand = subcommands.get(subcommandName);
  if (!subcommand) {
    throw new Error(`Unknown /ticket subcommand: ${subcommandName}`);
  }
  await subcommand.execute(interaction, context);
}

/**
 * Command-module export consumed by the auto-discovering command registry in
 * `src/commands/index.ts`.
 */
export const ticketBotCommand: BotCommand = defineCommand({
  data: ticketCommand,
  execute: handleTicketCommand,
});

export default ticketBotCommand;
