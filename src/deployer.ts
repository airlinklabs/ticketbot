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
  const application = client.application;
  if (!application) {
    throw new Error("The Discord application is not ready yet. Wait for the client to log in first.");
  }

  const desired = ticketCommand.toJSON();
  const comparison = desired as unknown as ApplicationCommandData;

  if (guildId) {
    const guild = client.guilds.cache.get(guildId) ?? (await client.guilds.fetch(guildId));
    const existing = await guild.commands.fetch();
    const current = existing.find((command) => command.name === desired.name);

    if (!current) {
      await guild.commands.create(desired);
      console.log(`[deploy] Registered /ticket in guild ${guild.name} (${guild.id}).`);
    } else if (!current.equals(comparison)) {
      await guild.commands.edit(current.id, desired);
      console.log(`[deploy] Updated /ticket in guild ${guild.name} (${guild.id}).`);
    } else {
      console.log(`[deploy] /ticket in guild ${guild.name} (${guild.id}) is already up to date.`);
    }
    return;
  }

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
