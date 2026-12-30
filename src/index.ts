import path from "node:path";
import { ActivityType, Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config.js";
import { createDatabase, runMigrations } from "./db.js";
import { deployCommands } from "./deployer.js";
import { handleInteraction, respondWithError, type BotContext } from "./interactions.js";
import { TicketService } from "./service.js";
import { TicketStore } from "./store.js";
import { startTicketWebhookServer, type WebhookServer } from "./webhook.js";

async function main(): Promise<void> {
  const config = loadConfig();

  const database = createDatabase(config.databasePath);
  try {
    await runMigrations(database.db);
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
  const store = new TicketStore(database.db);

  const service = new TicketService(store, path.join(config.dataDir, "transcripts"));
  const context: BotContext = { store, service };

  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });
  let webhookServer: WebhookServer | null = null;

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`[startup] Logged in as ${readyClient.user.tag}.`);

    try {
      readyClient.user.setPresence({
        status: "online",
        activities: [{ name: "How Can I help today??", type: ActivityType.Watching }],
      });
    } catch (error) {
      console.warn("[startup] Could not set bot presence:", error);
    }

    if (config.autoDeployCommands) {
      void deployCommands(readyClient, config.guildId).catch((error: unknown) => {
        console.error("[startup] Failed to register slash commands:", error);
      });
    } else {
      console.log("[startup] Automatic slash command registration is disabled.");
    }

    void (async () => {
      for (const guild of readyClient.guilds.cache.values()) {
        await service.reconcileGuild(guild).catch((error: unknown) => {
          console.error(`[startup] Failed to reconcile tickets for guild ${guild.id}:`, error);
        });
      }
    })();
  });

  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, context).catch((error: unknown) => {
      void respondWithError(interaction, error).catch((reportError: unknown) => {
        console.error("[ticket] Failed to report an interaction error:", reportError);
      });
    });
  });

  client.on(Events.ChannelDelete, (channel) => {
    void service.handleChannelDeleted(channel.id).catch((error: unknown) => {
      console.error(`[ticket] Failed to clean up ticket data for deleted channel ${channel.id}:`, error);
    });
  });

  client.on(Events.Warn, (warning) => {
    console.warn("[discord] Warning:", warning);
  });

  client.on(Events.Error, (error) => {
    console.error("[discord] Client error:", error);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] Received ${signal}; disconnecting.`);

    try {
      await webhookServer?.close();
    } catch (error) {
      console.error("[shutdown] Failed to stop the webhook receiver:", error);
    }

    try {
      await client.destroy();
    } catch (error) {
      console.error("[shutdown] Failed to destroy the Discord client:", error);
    }

    try {
      await database.close();
    } catch (error) {
      console.error("[shutdown] Failed to close the database connection:", error);
    }

    process.exit(0);
  };

  process.once("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  try {
    await client.login(config.token);
    if (config.webhookSecret) {
      webhookServer = await startTicketWebhookServer(client, service, {
        host: config.webhookHost,
        port: config.webhookPort,
        secret: config.webhookSecret,
        defaultGuildId: config.guildId,
        defaultUserId: config.webhookOwnerId,
      });
    } else {
      console.log("[startup] Webhook receiver is disabled; set WEBHOOK_SECRET to enable it.");
    }
  } catch (error) {
    await client.destroy();
    await database.close().catch(() => undefined);
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error("Fatal startup error:", error);
  process.exitCode = 1;
});
