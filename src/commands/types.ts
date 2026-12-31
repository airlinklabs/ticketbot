/**
 * Shared types for bot slash commands and subcommands.
 *
 * A top-level command module exports a `BotCommand` as either its default
 * export or a named `command` export. A subcommand module (for example under
 * `src/commands/tickets/`) exports a `BotSubcommand` as a named `subcommand`
 * export so it is composed into its parent command instead of registered as a
 * separate top-level command.
 */
import type {
  ChatInputCommandInteraction,
  SlashCommandBuilder,
  SlashCommandOptionsOnlyBuilder,
  SlashCommandSubcommandBuilder,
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

/**
 * One subcommand belonging to a parent slash command.
 *
 * `execute` receives a cached-guild interaction because parent commands such
 * as `/ticket` reject DMs before dispatching to their subcommands.
 */
export interface BotSubcommand {
  /** Optional sort position within the parent command (lower comes first). */
  order?: number;
  /** Subcommand definition built with discord.js's SlashCommandSubcommandBuilder. */
  data: SlashCommandSubcommandBuilder;
  /** Called when the parent command is invoked with this subcommand. */
  execute(
    interaction: ChatInputCommandInteraction<"cached">,
    context: BotContext,
  ): Promise<void>;
}

/**
 * Identity helper that gives subcommand modules full type checking and
 * autocomplete when defining `data` and `execute`.
 */
export function defineSubcommand(subcommand: BotSubcommand): BotSubcommand {
  return subcommand;
}
