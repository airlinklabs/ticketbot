/**
 * Environment configuration loader.
 *
 * All environment access is funneled through `loadConfig` so validation and
 * defaults live in one place. Callers can inject a custom environment object,
 * which keeps configuration tests isolated from the developer's real `.env`.
 */
import "dotenv/config";
import path from "node:path";
import { DEFAULT_WEBHOOK_PORT } from "./constants.js";
import { isSnowflake } from "./utils.js";

/**
 * Validated configuration required to run the bot and its optional webhook
 * receiver. Every path is resolved to an absolute path at load time so the
 * process behaves the same regardless of its current working directory later.
 */
export interface AppConfig {
  /** Discord bot token used to log in to the gateway. */
  token: string;
  /** Absolute path to the SQLite database file. */
  databasePath: string;
  /** Optional guild ID for instant slash-command deployment and webhook defaults. */
  guildId: string | null;
  /** Directory for local transcript backup files. */
  dataDir: string;
  /** Whether to register slash commands automatically after login. */
  autoDeployCommands: boolean;
  /** Local network interface the webhook HTTP server binds to. */
  webhookHost: string;
  /** TCP port the webhook HTTP server listens on. */
  webhookPort: number;
  /** Optional Discord user ID that owns webhook tickets without a `userId`. */
  webhookOwnerId: string | null;
}

/**
 * Parses common human-friendly boolean strings.
 *
 * Empty/missing values use the caller's fallback. Anything that is not a
 * recognized truthy or falsy value throws so a typo in `.env` fails loudly
 * instead of silently enabling or disabling a feature.
 */
function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;

  const normalized = value.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(normalized)) return true;
  if (["false", "0", "no", "off"].includes(normalized)) return false;

  throw new Error(`Invalid boolean value "${value}". Use true or false.`);
}

/**
 * Parses and validates a TCP port value.
 * Missing values fall back to the supplied default; invalid numbers fail with a
 * message naming `WEBHOOK_PORT` because that is the only port setting.
 */
function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("WEBHOOK_PORT must be an integer between 1 and 65535.");
  }
  return port;
}

/**
 * Reads process environment variables into a typed `AppConfig`.
 *
 * Required values throw immediately during startup. Optional values are
 * trimmed and normalized into either `null` or their expected primitive type,
 * and Discord IDs are validated as snowflakes before they can reach API calls.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Discord token is the only strictly required secret.
  const token = env["DISCORD_TOKEN"]?.trim();
  if (!token) {
    throw new Error("DISCORD_TOKEN is missing. Copy .env.example to .env and add your bot token.");
  }

  // SQLite path defaults to the data directory; :memory: is also accepted for tests.
  const databasePath = path.resolve(env["DATABASE_PATH"]?.trim() || "./data/tickets.sqlite");

  // GUILD_ID is optional; when present it must be a real Discord snowflake.
  const guildId = env["GUILD_ID"]?.trim() || null;
  if (guildId !== null && !isSnowflake(guildId)) {
    throw new Error("GUILD_ID must be a valid Discord server ID (17-20 digits) or left empty.");
  }

  // Optional fallback owner for webhook-created tickets (for example radar alerts).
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
    webhookOwnerId,
  };
}
