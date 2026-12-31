/**
 * Tests for slash-command deployment behavior.
 * Fake Discord command managers record the order of calls so we can assert
 * that both global and guild commands are cleared before anything is created.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "discord.js";
import { deployCommands } from "../src/deployer.js";

interface FakeCommandManager {
  fetch(): Promise<Map<string, { id: string; name: string }>>;
  set(commands: unknown[]): Promise<unknown>;
  create(command: unknown): Promise<unknown>;
}

/** Builds a fake command manager that logs operations into a shared list. */
function makeManager(
  name: string,
  existingCount: number,
  calls: string[],
): FakeCommandManager {
  const existing = new Map<string, { id: string; name: string }>();
  for (let index = 0; index < existingCount; index += 1) {
    existing.set(`cmd-${index}`, { id: `cmd-${index}`, name: `old-${index}` });
  }
  return {
    async fetch() {
      return existing;
    },
    async set(commands: unknown[]) {
      calls.push(`${name}:set:${commands.length}`);
    },
    async create(command: unknown) {
      const json = command as { name?: string };
      calls.push(`${name}:create:${json.name}`);
    },
  };
}

/** Builds a fake client with global commands and any provided guild managers. */
function makeClient(
  calls: string[],
  opts: { globalCount?: number; guilds?: Record<string, number> },
): Client {
  const guildMap = new Map<string, unknown>();
  for (const [guildId, existingCount] of Object.entries(opts.guilds ?? {})) {
    const manager = makeManager(`guild-${guildId}`, existingCount, calls);
    guildMap.set(guildId, {
      id: guildId,
      name: `Guild ${guildId}`,
      commands: manager,
    });
  }
  return {
    application: {
      commands: makeManager("global", opts.globalCount ?? 0, calls),
    },
    guilds: {
      cache: guildMap,
      async fetch(id: string) {
        const guild = guildMap.get(id);
        if (!guild) throw new Error(`unknown guild ${id}`);
        return guild;
      },
    },
  } as unknown as Client;
}

test("deploy clears global and guild commands before registering in both scopes", async () => {
  const calls: string[] = [];
  const client = makeClient(calls, {
    globalCount: 2,
    guilds: { "guild-1": 1, "guild-2": 1 },
  });

  await deployCommands(client, "guild-1");

  // All clears must happen before any create call.
  assert.deepEqual(calls, [
    "global:set:0",
    "guild-guild-1:set:0",
    "guild-guild-2:set:0",
    "guild-guild-1:create:server",
    "guild-guild-1:create:ticket",
    "global:create:server",
    "global:create:ticket",
  ]);
});

test("deploy without GUILD_ID clears cached guilds and registers globally", async () => {
  const calls: string[] = [];
  const client = makeClient(calls, {
    globalCount: 1,
    guilds: { "guild-1": 1 },
  });

  await deployCommands(client, null);

  assert.deepEqual(calls, [
    "global:set:0",
    "guild-guild-1:set:0",
    "global:create:server",
    "global:create:ticket",
  ]);
});
