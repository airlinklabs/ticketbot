/**
 * Auto-discovering slash-command registry.
 *
 * Built-in commands live in `src/commands/tickets/`; custom commands can be
 * added by dropping a module anywhere under `src/commands/` (for example
 * `src/commands/server/my-command.ts`). Each file that exports a `BotCommand`
 * as `default` or as a named `command` is loaded, validated, and registered
 * both globally and in the configured guild by the deployer.
 *
 * Subcommand modules export a `BotSubcommand` as a named `subcommand` export
 * and are composed into their parent command (for example every module in
 * `src/commands/tickets/` becomes a `/ticket` subcommand).
 *
 * Files without a command export (helpers, type modules, placeholders) are
 * ignored, so folders can contain supporting code too. Duplicate command or
 * subcommand names fail loudly instead of silently overwriting one another.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ChatInputCommandInteraction } from "discord.js";
import type { BotContext } from "../context.js";
import type { BotCommand, BotSubcommand } from "./types.js";

export {
  defineCommand,
  defineSubcommand,
  type BotCommand,
  type BotSubcommand,
} from "./types.js";

/** Directory represented by this module (`src/commands` or `dist/commands`). */
const commandsRoot = path.dirname(fileURLToPath(import.meta.url));
/** Match the running module extension so discovery works under tsx and Node. */
const moduleExtension = path.extname(fileURLToPath(import.meta.url)) === ".ts" ? ".ts" : ".js";

/** Narrows an imported module export to a valid `BotCommand`. */
export function isBotCommand(value: unknown): value is BotCommand {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { data?: unknown; execute?: unknown };
  if (typeof candidate.execute !== "function") return false;
  if (typeof candidate.data !== "object" || candidate.data === null) return false;
  const data = candidate.data as { name?: unknown; toJSON?: unknown };
  return typeof data.name === "string" && typeof data.toJSON === "function";
}

/** Narrows an imported module export to a valid `BotSubcommand`. */
export function isBotSubcommand(value: unknown): value is BotSubcommand {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { data?: unknown; execute?: unknown };
  if (typeof candidate.execute !== "function") return false;
  if (typeof candidate.data !== "object" || candidate.data === null) return false;
  const data = candidate.data as { name?: unknown; toJSON?: unknown };
  return typeof data.name === "string" && typeof data.toJSON === "function";
}

/** Recursively lists command module files in deterministic order. */
async function findCommandFiles(directory: string, extension: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const files: string[] = [];

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findCommandFiles(fullPath, extension)));
    } else if (
      entry.isFile() &&
      entry.name.endsWith(extension) &&
      !entry.name.endsWith(`.d${extension}`) &&
      path.resolve(fullPath) !== path.resolve(fileURLToPath(import.meta.url))
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

/**
 * Imports every command module in a directory and builds the registry.
 * Exported so tests and custom tooling can load commands from another folder;
 * the running bot uses `commandsRoot` (src/commands or dist/commands).
 */
export async function loadCommandsFromDirectory(
  directory: string,
  extension: string = moduleExtension,
): Promise<Map<string, BotCommand>> {
  const files = await findCommandFiles(directory, extension);
  const commands = new Map<string, BotCommand>();

  for (const file of files) {
    let loaded: Record<string, unknown>;
    try {
      loaded = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    } catch (error) {
      const relativePath = path.relative(directory, file);
      throw new Error(`Failed to load command module ${relativePath}.`, { cause: error });
    }

    // Support both `export default defineCommand(...)` and `export const command = ...`.
    const candidate = loaded["default"] ?? loaded["command"];
    if (candidate === undefined) continue;
    if (!isBotCommand(candidate)) {
      const relativePath = path.relative(directory, file);
      console.warn(
        `[commands] Ignoring ${relativePath}: default/command export must contain { data, execute }.`,
      );
      continue;
    }

    const name = candidate.data.name;
    if (commands.has(name)) {
      throw new Error(
        `Duplicate slash command name "${name}" in ${path.relative(directory, file)}.`,
      );
    }
    commands.set(name, candidate);
  }

  return commands;
}

/**
 * Imports every subcommand module in a directory and builds the ordered map
 * consumed by its parent command. Modules without a named `subcommand` export
 * (helpers, the parent command's own index module) are ignored.
 */
export interface LoadSubcommandsOptions {
  /** Files to skip, typically the parent command's own index module. */
  exclude?: readonly string[];
}

export async function loadSubcommandsFromDirectory(
  directory: string,
  extension: string = moduleExtension,
  options: LoadSubcommandsOptions = {},
): Promise<Map<string, BotSubcommand>> {
  const excluded = new Set((options.exclude ?? []).map((file) => path.resolve(file)));
  const files = (await findCommandFiles(directory, extension)).filter(
    (file) => !excluded.has(path.resolve(file)),
  );
  const subcommands = new Map<string, BotSubcommand>();
  const seen = new Set<string>();

  for (const file of files) {
    let loaded: Record<string, unknown>;
    try {
      loaded = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    } catch (error) {
      const relativePath = path.relative(directory, file);
      throw new Error(`Failed to load subcommand module ${relativePath}.`, { cause: error });
    }

    const candidate = loaded["subcommand"];
    if (candidate === undefined) continue;
    if (!isBotSubcommand(candidate)) {
      const relativePath = path.relative(directory, file);
      console.warn(
        `[commands] Ignoring ${relativePath}: subcommand export must contain { data, execute }.`,
      );
      continue;
    }

    const name = candidate.data.name;
    if (seen.has(name)) {
      throw new Error(
        `Duplicate slash subcommand name "${name}" in ${path.relative(directory, file)}.`,
      );
    }
    seen.add(name);
    subcommands.set(name, candidate);
  }

  const ordered = [...subcommands.values()].sort((a, b) => {
    if (a.order !== undefined || b.order !== undefined) {
      const aOrder = a.order ?? Number.MAX_SAFE_INTEGER;
      const bOrder = b.order ?? Number.MAX_SAFE_INTEGER;
      if (aOrder !== bOrder) return aOrder - bOrder;
    }
    return a.data.name.localeCompare(b.data.name);
  });
  return new Map(ordered.map((subcommand) => [subcommand.data.name, subcommand]));
}

/** Imports every command module under `src/commands/` and builds the registry. */
async function discoverCommands(): Promise<Map<string, BotCommand>> {
  return loadCommandsFromDirectory(commandsRoot);
}

/** Cached registry promise so commands are discovered once per process. */
let commandRegistry: Promise<Map<string, BotCommand>> | null = null;

function getCommandRegistry(): Promise<Map<string, BotCommand>> {
  commandRegistry ??= discoverCommands();
  return commandRegistry;
}

/** Returns every discovered slash command, including `/ticket` and custom commands. */
export async function getCommands(): Promise<BotCommand[]> {
  return [...(await getCommandRegistry()).values()];
}

/** Looks up a discovered command by its Discord command name. */
export async function findCommand(name: string): Promise<BotCommand | undefined> {
  return (await getCommandRegistry()).get(name);
}

/**
 * Dispatches a chat-input interaction to the matching command module.
 * Returns false when no command owns the name (for example a stale command).
 */
export async function handleSlashCommand(
  interaction: ChatInputCommandInteraction,
  context: BotContext,
): Promise<boolean> {
  const command = await findCommand(interaction.commandName);
  if (!command) return false;
  await command.execute(interaction, context);
  return true;
}
