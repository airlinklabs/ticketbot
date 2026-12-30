import { Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config.js";
import { deployCommands } from "./deployer.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

  try {
    const readyClient = await new Promise<Client<true>>((resolve, reject) => {
      client.once(Events.ClientReady, resolve);
      void client.login(config.token).catch(reject);
    });

    console.log(`[deploy] Connected as ${readyClient.user.tag}.`);
    await deployCommands(readyClient, config.guildId);
  } finally {
    await client.destroy().catch(() => undefined);
  }
}

main().catch((error: unknown) => {
  console.error("Failed to deploy slash commands:", error);
  process.exitCode = 1;
});
