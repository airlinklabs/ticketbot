/**
 * Tests for slash-command discovery/registration helpers.
 *
 * Custom commands are ordinary modules dropped under `src/commands/`; these
 * tests exercise the same directory loader against temporary fixture folders
 * so adding a file is enough to register a new command.
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  defineCommand,
  defineSubcommand,
  findCommand,
  getCommands,
  handleSlashCommand,
  isBotCommand,
  isBotSubcommand,
  loadCommandsFromDirectory,
  loadSubcommandsFromDirectory,
} from "../src/commands/index.js";
import type { ChatInputCommandInteraction } from "discord.js";
import type { BotContext } from "../src/context.js";

// A minimal fake command payload; the loader only needs name + toJSON.
function fixtureCommand(name: string): string {
  return `export default {
  data: { name: ${JSON.stringify(name)}, toJSON: () => ({ name: ${JSON.stringify(name)} }) },
  async execute() {},
};\n`;
}

// Real command directory must always expose the built-in /ticket and /server commands.
test("command registry discovers built-in /ticket and /server and rejects unknown commands", async () => {
  const commands = await getCommands();
  assert.ok(commands.some((command) => command.data.name === "ticket"));
  assert.ok(commands.some((command) => command.data.name === "server"));
  assert.equal((await findCommand("ticket"))?.data.name, "ticket");
  assert.equal((await findCommand("server"))?.data.name, "server");
  assert.equal(await findCommand("definitely-not-a-command"), undefined);

  const fakeContext = {} as BotContext;
  const handled = await handleSlashCommand(
    { commandName: "definitely-not-a-command" } as unknown as ChatInputCommandInteraction,
    fakeContext,
  );
  assert.equal(handled, false);
});

// Both default exports and named `command` exports are accepted; helpers ignored.
test("custom command modules are loaded from directories and subfolders", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "free-hostbot-commands-"));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  await mkdir(path.join(directory, "nested"));
  await writeFile(path.join(directory, "ping.mjs"), fixtureCommand("ping"));
  await writeFile(path.join(directory, "nested", "pong.mjs"), fixtureCommand("pong"));
  await writeFile(
    path.join(directory, "named.mjs"),
    `export const command = {
  data: { name: "named", toJSON: () => ({ name: "named" }) },
  async execute() {},
};\n`,
  );
  await writeFile(
    path.join(directory, "helper.mjs"),
    "export const helper = 42;\n",
  );

  const commands = await loadCommandsFromDirectory(directory, ".mjs");
  assert.deepEqual([...commands.keys()].sort(), ["named", "ping", "pong"]);
});

// Duplicate slash-command names must fail loudly rather than overwrite silently.
test("duplicate command names throw during discovery", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "free-hostbot-commands-"));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  await writeFile(path.join(directory, "first.mjs"), fixtureCommand("duplicate"));
  await writeFile(path.join(directory, "second.mjs"), fixtureCommand("duplicate"));

  await assert.rejects(
    () => loadCommandsFromDirectory(directory, ".mjs"),
    /Duplicate slash command name "duplicate"/,
  );
});

// Subcommands are discovered from named `subcommand` exports and sorted by order.
test("subcommand modules are loaded, ordered, and ignored by top-level discovery", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "free-hostbot-subcommands-"));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const fixtureSubcommand = (name: string, order?: number): string => `export const subcommand = {
  ${order === undefined ? "" : `order: ${order},`}
  data: { name: ${JSON.stringify(name)}, toJSON: () => ({ name: ${JSON.stringify(name)} }) },
  async execute() {},
};
`;

  await writeFile(path.join(directory, "late.mjs"), fixtureSubcommand("late", 20));
  await writeFile(path.join(directory, "early.mjs"), fixtureSubcommand("early", 10));
  await writeFile(path.join(directory, "unordered.mjs"), fixtureSubcommand("unordered"));
  await writeFile(path.join(directory, "helper.mjs"), "export const helper = 42;\n");
  await writeFile(
    path.join(directory, "top-level.mjs"),
    fixtureCommand("top-level"),
  );

  const subcommands = await loadSubcommandsFromDirectory(directory, ".mjs");
  assert.deepEqual([...subcommands.keys()], ["early", "late", "unordered"]);

  // A subcommand-only module must not be registered as a separate top-level command.
  const topLevel = await loadCommandsFromDirectory(directory, ".mjs");
  assert.deepEqual([...topLevel.keys()], ["top-level"]);
});

// Duplicate subcommand names fail loudly instead of overwriting one another.
test("duplicate subcommand names throw during discovery", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "free-hostbot-subcommands-"));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const duplicate = `export const subcommand = {
  data: { name: "duplicate", toJSON: () => ({ name: "duplicate" }) },
  async execute() {},
};
`;
  await writeFile(path.join(directory, "first.mjs"), duplicate);
  await writeFile(path.join(directory, "second.mjs"), duplicate);

  await assert.rejects(
    () => loadSubcommandsFromDirectory(directory, ".mjs"),
    /Duplicate slash subcommand name "duplicate"/,
  );
});

// Export guards and identity helpers keep custom command modules type-safe.
test("isBotCommand/isBotSubcommand validate shapes and define helpers return them", () => {
  const command = defineCommand({
    data: { name: "example", toJSON: () => ({ name: "example" }) } as never,
    async execute() {},
  });
  assert.equal(isBotCommand(command), true);
  assert.equal(isBotCommand({ data: { name: "missing-execute" } }), false);
  assert.equal(isBotCommand(null), false);

  const subcommand = defineSubcommand({
    data: { name: "example", toJSON: () => ({ name: "example" }) } as never,
    async execute() {},
  });
  assert.equal(isBotSubcommand(subcommand), true);
  assert.equal(isBotSubcommand({ data: { name: "missing-execute" } }), false);
  assert.equal(isBotSubcommand(null), false);
});
