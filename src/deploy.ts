/**
 * Standalone slash-command deployment entry point (`npm run deploy`).
 *
 * Boots a minimal Discord client, waits for the gateway to report ready, pushes
 * all discovered command definitions (`/ticket` plus custom command modules),
 * and disconnects. Useful after changing command options without restarting
 * the ticket bot process itself.
 */
import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config.js";
import { deployCommands } from "./deployer.js";

async function main(): Promise<void> {
  const config = loadConfig();

  // Only the Guilds intent is needed: we never handle messages in this script.
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  try {
    // Discord.js requires a logged-in, ready client before it exposes the
    // application command manager. Convert the event into a Promise.
    const readyClient = await new Promise<Client<true>>((resolve, reject) => {
      client.once(Events.ClientReady, resolve);
      void client.login(config.token).catch(reject);
    });

    console.log(`[deploy] Connected as ${readyClient.user.tag}.`);
    await deployCommands(readyClient, config.guildId);
  } finally {
    // Always close the gateway connection, even if command deployment failed.
    await client.destroy().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  console.error("Failed to deploy slash commands:", error);
  process.exitCode = 1;
});
