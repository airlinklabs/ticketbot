/**
 * `/server` slash command definition and subcommand router.
 *
 * Subcommands live in this directory and export a `BotSubcommand` as the named
 * `subcommand` export. This index auto-discovers those modules, composes them
 * into a single SlashCommandBuilder for deployment (deployer.ts), and
 * dispatches incoming `/server` interactions to the matching subcommand.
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

/** Directory containing the `/server` subcommand modules. */
const serverDirectory = path.dirname(fileURLToPath(import.meta.url));

// Discover every module in this folder that exports `subcommand`, ordered by
// each module's optional `order` field and then by name. Skip this index file
// so the parent command never tries to import itself while it is evaluating.
const subcommands = await loadSubcommandsFromDirectory(serverDirectory, undefined, {
  exclude: [fileURLToPath(import.meta.url)],
});

/** Complete `/server` command definition sent to Discord by the deployer. */
export const serverCommand = new SlashCommandBuilder()
  .setName("server")
  .setDescription("Manage hosted servers")
  // Guild-only context and guild-install integration: server controls require a server.
  .setContexts(InteractionContextType.Guild)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall);

for (const subcommand of subcommands.values()) {
  serverCommand.addSubcommand(subcommand.data);
}

/** Handles every `/server` subcommand, routing to its discovered module. */
export async function handleServerCommand(
  interaction: ChatInputCommandInteraction,
  context: BotContext,
): Promise<void> {
  // All server management features rely on server context, so reject DMs.
  if (!interaction.inCachedGuild()) {
    throw new UserError("The `/server` command can only be used inside a server.");
  }

  const subcommandName = interaction.options.getSubcommand(true);
  const subcommand = subcommands.get(subcommandName);
  if (!subcommand) {
    throw new Error(`Unknown /server subcommand: ${subcommandName}`);
  }
  await subcommand.execute(interaction, context);
}

/**
 * Command-module export consumed by the auto-discovering command registry in
 * `src/commands/index.ts`.
 */
export const serverBotCommand: BotCommand = defineCommand({
  data: serverCommand,
  execute: handleServerCommand,
});

export default serverBotCommand;
