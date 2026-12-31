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
  findCommand,
  getCommands,
  handleSlashCommand,
  isBotCommand,
  loadCommandsFromDirectory,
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

// Real command directory must always expose the built-in /ticket command.
test("command registry discovers built-in /ticket and rejects unknown commands", async () => {
  const commands = await getCommands();
  assert.ok(commands.some((command) => command.data.name === "ticket"));
  assert.equal((await findCommand("ticket"))?.data.name, "ticket");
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

// Export guard and identity helper keep custom command modules type-safe.
test("isBotCommand validates shape and defineCommand returns the same object", () => {
  const command = defineCommand({
    data: { name: "example", toJSON: () => ({ name: "example" }) } as never,
    async execute() {},
  });
  assert.equal(isBotCommand(command), true);
  assert.equal(isBotCommand({ data: { name: "missing-execute" } }), false);
  assert.equal(isBotCommand(null), false);
});
