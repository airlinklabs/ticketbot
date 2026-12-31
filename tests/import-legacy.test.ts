/**
 * Tests for the legacy JSON importer.
 *
 * The hosting startup script re-runs `import-json` on every boot while the
 * original JSON file stays frozen, so imports must be non-destructive and
 * must never move ticket counters backwards.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase, runMigrations, type DatabaseConnection } from "../src/db.js";
import { importLegacyData, parseLegacyData } from "../src/import-legacy.js";
import { TicketStore } from "../src/store.js";
import type { GuildConfig } from "../src/types.js";

const legacyConfig: GuildConfig = {
  staffRoleId: "role-staff",
  categoryId: "category-1",
  logChannelId: null,
  maxOpenPerUser: 1,
};

const legacyDoc = {
  version: 1,
  guilds: { "guild-1": legacyConfig },
  tickets: [
    {
      id: "guild-1-1",
      guildId: "guild-1",
      channelId: "channel-1",
      messageId: "message-1",
      ownerId: "owner-1",
      number: 1,
      subject: "First",
      details: "",
      status: "open",
      claimedBy: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      closedAt: null,
      closedBy: null,
      closeReason: null,
    },
    {
      id: "guild-1-2",
      guildId: "guild-1",
      channelId: "channel-2",
      messageId: "message-2",
      ownerId: "owner-2",
      number: 2,
      subject: "Second",
      details: "",
      status: "open",
      claimedBy: null,
      createdAt: "2026-01-02T00:00:00.000Z",
      closedAt: null,
      closedBy: null,
      closeReason: null,
    },
  ],
  // Deliberately stale: lower than the highest imported ticket number.
  counters: { "guild-1": 1 },
};

// Imports everything once, then raises counters past existing ticket numbers.
test("legacy import inserts missing records and protects numbering", async (t) => {
  const database: DatabaseConnection = createDatabase(":memory:");
  t.after(async () => {
    await database.close();
  });
  await runMigrations(database.db);
  const store = new TicketStore(database.db);

  const first = await importLegacyData(database.db, parseLegacyData(legacyDoc));
  assert.deepEqual(first, {
    guilds: 1,
    tickets: 2,
    counters: 1,
    skippedGuilds: 0,
    skippedTickets: 0,
  });
  assert.equal((await store.getGuildConfig("guild-1"))?.maxOpenPerUser, 1);
  assert.equal((await store.getTicketByChannel("channel-2"))?.number, 2);
  // Next allocation must be 3 even though the JSON counter said 1.
  assert.equal(await store.allocateTicketNumber("guild-1"), 3);
});

// Re-running with frozen JSON must not revert runtime config/ticket changes or
// reset the counter below newly allocated tickets.
test("re-running legacy import does not overwrite newer SQLite state", async (t) => {
  const database: DatabaseConnection = createDatabase(":memory:");
  t.after(async () => {
    await database.close();
  });
  await runMigrations(database.db);
  const store = new TicketStore(database.db);

  await importLegacyData(database.db, parseLegacyData(legacyDoc));

  await store.setGuildConfig("guild-1", { ...legacyConfig, maxOpenPerUser: 5 });
  const firstTicket = await store.getTicketByChannel("channel-1");
  assert.ok(firstTicket);
  await store.saveTicket({
    ...firstTicket,
    status: "closed",
    subject: "Updated at runtime",
    closedAt: "2026-01-03T00:00:00.000Z",
    closedBy: "staff-1",
  });

  // A new ticket was created after migration, taking number 3.
  const newNumber = await store.allocateTicketNumber("guild-1");
  assert.equal(newNumber, 3);
  await store.addTicket({
    ...firstTicket,
    id: "guild-1-3",
    channelId: "channel-3",
    messageId: null,
    number: 3,
    subject: "After migration",
    status: "open",
    closedAt: null,
    closedBy: null,
  });

  const second = await importLegacyData(database.db, parseLegacyData(legacyDoc));
  assert.deepEqual(second, {
    guilds: 0,
    tickets: 0,
    counters: 1,
    skippedGuilds: 1,
    skippedTickets: 2,
  });
  assert.equal((await store.getGuildConfig("guild-1"))?.maxOpenPerUser, 5);
  assert.equal((await store.getTicketByChannel("channel-1"))?.status, "closed");
  assert.equal((await store.getTicketByChannel("channel-1"))?.subject, "Updated at runtime");
  assert.equal((await store.getTicketByChannel("channel-3"))?.number, 3);
  // Counter stayed at 3 (not lowered back to the JSON's 1), so next is 4.
  assert.equal(await store.allocateTicketNumber("guild-1"), 4);
});

// Validation errors still fail before touching the database.
test("parseLegacyData validates document structure", () => {
  assert.throws(() => parseLegacyData(null), /JSON object/);
  assert.throws(() => parseLegacyData({ version: 2, guilds: {}, tickets: [], counters: {} }), /version/);
  assert.throws(() => parseLegacyData({ version: 1, guilds: {} }), /missing required sections/);
});
