import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";

const baseEnv = {
  DISCORD_TOKEN: "test-token",
};

test("loadConfig requires DISCORD_TOKEN", () => {
  assert.throws(() => loadConfig({}), /DISCORD_TOKEN is missing/);
  assert.throws(() => loadConfig({ DISCORD_TOKEN: "   " }), /DISCORD_TOKEN is missing/);
});

test("loadConfig applies defaults for optional settings", () => {
  const config = loadConfig(baseEnv);
  assert.equal(config.token, "test-token");
  assert.equal(config.databasePath, path.resolve("./data/tickets.sqlite"));
  assert.equal(config.guildId, null);
  assert.equal(config.dataDir, path.resolve("./data"));
  assert.equal(config.autoDeployCommands, true);
  assert.equal(config.webhookHost, "0.0.0.0");
  assert.equal(config.webhookPort, 3001);
  assert.equal(config.webhookSecret, null);
  assert.equal(config.webhookOwnerId, null);
});

test("loadConfig reads explicit optional settings", () => {
  const config = loadConfig({
    ...baseEnv,
    DATABASE_PATH: "/tmp/custom-tickets.sqlite",
    GUILD_ID: "123456789012345678",
    DATA_DIR: "/tmp/custom-tickets",
    AUTO_DEPLOY_COMMANDS: "false",
    WEBHOOK_HOST: "127.0.0.1",
    WEBHOOK_PORT: "4567",
    WEBHOOK_SECRET: "secret",
    WEBHOOK_OWNER_ID: "345678901234567890",
  });

  assert.equal(config.databasePath, path.resolve("/tmp/custom-tickets.sqlite"));
  assert.equal(config.guildId, "123456789012345678");
  assert.equal(config.dataDir, path.resolve("/tmp/custom-tickets"));
  assert.equal(config.autoDeployCommands, false);
  assert.equal(config.webhookHost, "127.0.0.1");
  assert.equal(config.webhookPort, 4567);
  assert.equal(config.webhookSecret, "secret");
  assert.equal(config.webhookOwnerId, "345678901234567890");
});

test("loadConfig validates GUILD_ID and boolean values", () => {
  assert.throws(
    () => loadConfig({ ...baseEnv, GUILD_ID: "not-a-snowflake" }),
    /GUILD_ID must be a valid Discord server ID/,
  );
  assert.throws(
    () => loadConfig({ ...baseEnv, AUTO_DEPLOY_COMMANDS: "sometimes" }),
    /Invalid boolean value/,
  );
  assert.throws(
    () => loadConfig({ ...baseEnv, WEBHOOK_PORT: "65536" }),
    /WEBHOOK_PORT must be an integer/,
  );
  assert.throws(
    () => loadConfig({ ...baseEnv, WEBHOOK_OWNER_ID: "not-a-user" }),
    /WEBHOOK_OWNER_ID must be a valid Discord user ID/,
  );
});
