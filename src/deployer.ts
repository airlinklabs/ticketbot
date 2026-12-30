/**
 * Slash-command registration helpers shared by startup and the deploy script.
 *
 * The bot owns only its `/ticket` command. Existing unrelated commands are
 * never touched, and unchanged `/ticket` definitions are not rewritten.
 */
import type { ApplicationCommandData, Client } from "discord.js";
import { ticketCommand } from "./commands.js";

/**
 * Registers or updates the /ticket command without rewriting unrelated
 * commands. Unchanged commands are left alone, which avoids unnecessary API
 * writes (and global command rate limits) on frequent restarts.
 *
 * Guild-scoped commands (GUILD_ID set) are available immediately; global
 * commands can take up to an hour to propagate.
 */
export async function deployCommands(client: Client, guildId: string | null): Promise<void> {
  // Application is only populated after the client has logged in.
  const application = client.application;
  if (!application) {
    throw new Error("The Discord application is not ready yet. Wait for the client to log in first.");
  }

  // Convert the builder into the plain JSON shape Discord expects, then use the
  // same shape for equality comparison against existing API commands.
  const desired = ticketCommand.toJSON();
  const comparison = desired as unknown as ApplicationCommandData;

  // Guild-scoped deployment path: instant availability for a single server.
  if (guildId) {
    const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
    const existing = await guild.commands.fetch();
    const current = existing.find((command) => command.name === desired.name);

    if (!current) {
      // First deployment to this guild.
      await guild.commands.create(desired);
      console.log(`[deploy] Registered /ticket in guild ${guild.name} (${guild.id}).`);
    } else if (!current.equals(comparison)) {
      // Options or descriptions changed; overwrite only this command.
      await guild.commands.edit(current.id, desired);
      console.log(`[deploy] Updated /ticket in guild ${guild.name} (${guild.id}).`);
    } else {
      console.log(`[deploy] /ticket in guild ${guild.name} (${guild.id}) is already up to date.`);
    }
    return;
  }

  // Global deployment path: works in every server after Discord propagates it.
  const existing = await application.commands.fetch();
  const current = existing.find((command) => command.name === desired.name);

  if (!current) {
    await application.commands.create(desired);
    console.log("[deploy] Registered /ticket globally.");
  } else if (!current.equals(comparison)) {
    await application.commands.edit(current.id, desired);
    console.log("[deploy] Updated /ticket globally.");
  } else {
    console.log("[deploy] /ticket globally is already up to date.");
    return;
  }

  console.log(
    "[deploy] Global commands can take up to an hour to appear; set GUILD_ID for instant registration.",
  );
}
