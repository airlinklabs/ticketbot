/**
 * Main bot entry point (`npm start` / `npm run start:dist`).
 *
 * Startup sequence:
 * 1. Load and validate environment configuration.
 * 2. Open SQLite and apply pending Drizzle migrations.
 * 3. Create the store/service layer and Discord client.
 * 4. Register Discord event handlers (ready, interactions, channel deletes).
 * 5. Log in to Discord and start the ticket webhook HTTP receiver.
 *
 * Shutdown handlers ensure the webhook server, Discord gateway, and SQLite
 * connection are closed cleanly when the host sends SIGINT or SIGTERM.
 */
import path from "node:path";
import { ActivityType, Client, Events, GatewayIntentBits } from "discord.js";
import { loadConfig } from "./config.js";
import { createDatabase, runMigrations } from "./db.js";
import { deployCommands } from "./deployer.js";
import type { BotContext } from "./context.js";
import { handleInteraction, respondWithError } from "./interactions.js";
import { TicketService } from "./service.js";
import { TicketStore } from "./store.js";
import { startTicketWebhookServer, type WebhookServer } from "./webhook.js";

async function main(): Promise<void> {
  // Load configuration first so a missing DISCORD_TOKEN fails before opening files.
  const config = loadConfig();

  // Open SQLite and bring the schema up to date. If migrations fail we close
  // the handle before rethrowing so the process can exit without dangling fds.
  const database = createDatabase(config.databasePath);
  try {
    await runMigrations(database.db);
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }

  // Shared storage/service layer used by both slash interactions and webhooks.
  const store = new TicketStore(database.db);
  const service = new TicketService(store, path.join(config.dataDir, "transcripts"));
  const context: BotContext = { store, service };

  // Guilds intent is enough for slash commands, channels, and members; the bot
  // never reads regular message content.
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
  });

  // Kept at outer scope so the shutdown handler can stop it.
  let webhookServer: WebhookServer | null = null;

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`[startup] Logged in as ${readyClient.user.tag}.`);

    // Presence failures are non-fatal (for example rate limits at startup).
    try {
      readyClient.user.setPresence({
        status: "online",
        activities: [{ name: "How Can I help today??", type: ActivityType.Watching }],
      });
    } catch (error) {
      console.warn("[startup] Could not set bot presence:", error);
    }

    // Slash commands are deployed in the background so a Discord API hiccup
    // does not block the bot from handling existing tickets/webhooks.
    if (config.autoDeployCommands) {
      void deployCommands(readyClient, config.guildId).catch((error: unknown) => {
        console.error("[startup] Failed to register slash commands:", error);
      });
    } else {
      console.log("[startup] Automatic slash command registration is disabled.");
    }

    // Reconcile persisted open tickets against live channels so tickets whose
    // channels were deleted while offline are marked closed instead of sticking.
    void (async () => {
      for (const guild of readyClient.guilds.cache.values()) {
        await service.reconcileGuild(guild).catch((error: unknown) => {
          console.error(`[startup] Failed to reconcile tickets for guild ${guild.id}:`, error);
        });
      }
    })();
  });

  // Route every slash command, button, and modal submit into the central handler.
  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, context).catch((error: unknown) => {
      // Interaction handlers are expected to catch their own errors; this is the
      // last-resort fallback that logs and replies with a generic error message.
      void respondWithError(interaction, error).catch((reportError: unknown) => {
        console.error("[ticket] Failed to report an interaction error:", reportError);
      });
    });
  });

  // When a ticket channel is manually deleted in Discord, mark its record closed.
  client.on(Events.ChannelDelete, (channel) => {
    void service.handleChannelDeleted(channel.id).catch((error: unknown) => {
      console.error(`[ticket] Failed to clean up ticket data for deleted channel ${channel.id}:`, error);
    });
  });

  // Surface non-fatal Discord gateway/library warnings and errors in logs.
  client.on(Events.Warn, (warning) => {
    console.warn("[discord] Warning:", warning);
  });
  client.on(Events.Error, (error) => {
    console.error("[discord] Client error:", error);
  });

  // Idempotent shutdown: signals can arrive twice (for example Ctrl+C then a
  // host timeout signal), so only the first invocation runs cleanup.
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[shutdown] Received ${signal}; disconnecting.`);

    // Each resource is closed independently so one failure does not leak others.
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
    // Log in first so the client is ready before the webhook receiver can use it.
    await client.login(config.token);
    webhookServer = await startTicketWebhookServer(client, service, {
      host: config.webhookHost,
      port: config.webhookPort,
      defaultGuildId: config.guildId,
      defaultUserId: config.webhookOwnerId,
    });
  } catch (error) {
    // Startup failed after some resources were opened; release them before exiting.
    await client.destroy();
    await database.close().catch(() => undefined);
    throw error;
  }
}

main().catch((error: unknown) => {
  console.error("Fatal startup error:", error);
  process.exitCode = 1;
});
