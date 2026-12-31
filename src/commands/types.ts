/**
 * Shared types for top-level bot slash commands.
 *
 * A custom command module can export a `BotCommand` as either its default
 * export or a named `command` export; the loader in `src/commands/index.ts`
 * discovers it automatically and registers it alongside `/ticket`.
 */
import type {
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandsOnlyBuilder,
} from "discord.js";
import type { BotContext } from "../context.js";

/** Any slash-command builder shape produced by discord.js's SlashCommandBuilder. */
export type SlashCommandData =
  | SlashCommandBuilder
  | SlashCommandOptionsOnlyBuilder
  | SlashCommandSubcommandsOnlyBuilder;

/** One top-level slash command: its Discord definition and interaction handler. */
export interface BotCommand {
  /** Command definition built with discord.js's SlashCommandBuilder. */
  data: SlashCommandData;
  /** Called when Discord invokes this command; errors flow to the error boundary. */
  execute(
    interaction: ChatInputCommandInteraction,
    context: BotContext,
  ): Promise<void>;
}

/**
 * Identity helper that gives custom command modules full type checking and
 * autocomplete when defining `data` and `execute`.
 */
export function defineCommand(command: BotCommand): BotCommand {
  return command;
}
