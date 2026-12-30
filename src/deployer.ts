/**
 * Slash-command registration helpers shared by startup and the deploy script.
 *
 * The bot owns only its `/ticket` command. To prevent stale or duplicate slash
 * commands from older deployments, every deployment first clears existing
 * global commands and existing per-guild commands for the configured guild
 * (and every cached guild), then registers `/ticket` fresh in both scopes:
 * - in the configured guild immediately (when `GUILD_ID` is set), and
 * - globally for all servers (Discord may take up to an hour to propagate).
 */
import type { Client, Guild } from "discord.js";
import { ticketCommand } from "./commands/tickets/index.js";

/** Discord.js guild fetch fallback used only when the guild is not cached. */
async function resolveConfiguredGuild(client: Client, guildId: string): Promise<Guild> {
  const cached = client.guilds.cache.get(guildId);
  if (cached) return cached;
  return client.guilds.fetch(guildId);
}

/**
 * Clears all existing global and guild slash commands, then registers `/ticket`
 * globally and (when configured) in the given guild.
 *
 * Guild-scoped commands are available immediately; global commands can take up
 * to an hour to propagate. Clearing first ensures removed/renamed commands do
 * not linger and that guild/global copies cannot drift or duplicate.
 */
export async function deployCommands(client: Client, guildId: string | null): Promise<void> {
  // Application is only populated after the client has logged in.
  const application = client.application;
  if (!application) {
    throw new Error("The Discord application is not ready yet. Wait for the client to log in first.");
  }

  // Convert the builder into the plain JSON shape Discord expects.
  const desired = ticketCommand.toJSON();

  // Collect every guild whose per-guild commands we should clear. Clearing is
  // scoped to this application, so it never touches other bots' commands.
  const guilds = new Map<string, Guild>();
  for (const guild of client.guilds.cache.values()) {
    guilds.set(guild.id, guild);
  }
  const configuredGuild = guildId ? await resolveConfiguredGuild(client, guildId) : null;
  if (configuredGuild) {
    guilds.set(configuredGuild.id, configuredGuild);
  }

  // Step 1: clear all existing global commands first.
  const existingGlobal = await application.commands.fetch();
  if (existingGlobal.size > 0) {
    await application.commands.set([]);
    console.log(`[deploy] Cleared ${existingGlobal.size} global command(s).`);
  } else {
    console.log("[deploy] No global commands to clear.");
  }

  // Step 2: clear all existing guild commands before registering anything.
  for (const guild of guilds.values()) {
    const existing = await guild.commands.fetch();
    if (existing.size > 0) {
      await guild.commands.set([]);
      console.log(
        `[deploy] Cleared ${existing.size} command(s) in guild ${guild.name} (${guild.id}).`,
      );
    }
  }

  // Step 3: register /ticket in the configured guild for instant availability.
  if (configuredGuild) {
    await configuredGuild.commands.create(desired);
    console.log(
      `[deploy] Registered /ticket in guild ${configuredGuild.name} (${configuredGuild.id}).`,
    );
  } else {
    console.log("[deploy] GUILD_ID is not set; skipping instant guild registration.");
  }

  // Step 4: register /ticket globally in every server as well.
  await application.commands.create(desired);
  console.log("[deploy] Registered /ticket globally.");
  console.log("[deploy] Global commands can take up to an hour to appear.");
}
