/**
 * Auto-discovering slash-command registry.
 *
 * Built-in commands live in `src/commands/tickets/`; custom commands can be
 * added by dropping a module anywhere under `src/commands/` (for example
 * `src/commands/server/my-command.ts`). Each file that exports a `BotCommand`
 * as `default` or as a named `command` is loaded, validated, and registered
 * both globally and in the configured guild by the deployer.
 *
 * Files without a command export (helpers, type modules, placeholders) are
 * ignored, so folders can contain supporting code too. Duplicate command names
 * fail loudly instead of silently overwriting one another.
 */
import { readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ChatInputCommandInteraction } from "discord.js";
import type { BotContext } from "../context.js";
import type { BotCommand } from "./types.js";

export { defineCommand, type BotCommand } from "./types.js";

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
