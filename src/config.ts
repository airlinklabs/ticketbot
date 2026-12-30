import "dotenv/config";
import path from "node:path";
import { DEFAULT_WEBHOOK_PORT } from "./constants.js";
import { isSnowflake } from "./utils.js";

export interface AppConfig {
  token: string;
  databasePath: string;
  guildId: string | null;
  dataDir: string;
  autoDeployCommands: boolean;
  webhookHost: string;
  webhookPort: number;
  webhookSecret: string | null;
  webhookOwnerId: string | null;
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;

  throw new Error(`Invalid boolean value "${value}". Use true or false.`);
}

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("WEBHOOK_PORT must be an integer between 1 and 65535.");
  }
  return port;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const token = env["DISCORD_TOKEN"]?.trim();
  if (!token) {
    throw new Error("DISCORD_TOKEN is missing. Copy .env.example to .env and add your bot token.");
  }

  const databasePath = path.resolve(env["DATABASE_PATH"]?.trim() || "./data/tickets.sqlite");

  const guildId = env["GUILD_ID"]?.trim() || null;
  if (guildId !== null && !isSnowflake(guildId)) {
    throw new Error("GUILD_ID must be a valid Discord server ID (17-20 digits) or left empty.");
  }

  const webhookOwnerId = env["WEBHOOK_OWNER_ID"]?.trim() || null;
  if (webhookOwnerId !== null && !isSnowflake(webhookOwnerId)) {
    throw new Error("WEBHOOK_OWNER_ID must be a valid Discord user ID (17-20 digits) or left empty.");
  }

  return {
    token,
    databasePath,
    guildId,
    dataDir: path.resolve(env["DATA_DIR"]?.trim() || "./data"),
    autoDeployCommands: parseBoolean(env["AUTO_DEPLOY_COMMANDS"], true),
    webhookHost: env["WEBHOOK_HOST"]?.trim() || "0.0.0.0",
    webhookPort: parsePort(env["WEBHOOK_PORT"], DEFAULT_WEBHOOK_PORT),
    webhookSecret: env["WEBHOOK_SECRET"]?.trim() || null,
    webhookOwnerId,
  };
}
