/**
 * Integration tests for `TicketStore` against real SQLite databases.
 * Most tests use an in-memory database with Drizzle migrations applied; one
 * test uses a temporary file database to verify data survives reconnects.
 */
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createDatabase, runMigrations, type DatabaseConnection } from "../src/db.js";
import { TicketStore } from "../src/store.js";
import type { GuildConfig, Ticket } from "../src/types.js";

// Sample guild configuration reused across store tests.
const config: GuildConfig = {
  staffRoleId: "role-1",
  categoryId: "category-1",
  logChannelId: "log-1",
  maxOpenPerUser: 2,
};

/** Builds a complete open ticket with sensible defaults plus test overrides. */
function makeTicket(overrides: Partial<Ticket> & Pick<Ticket, "id" | "channelId" | "number">): Ticket {
  return {
    guildId: "guild-1",
    messageId: `message-${overrides.number}`,
    ownerId: "owner-1",
    openedById: null,
    subject: `Ticket ${overrides.number}`,
    details: "",
    status: "open",
    claimedBy: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    closedAt: null,
    closedBy: null,
    closeReason: null,
    source: "discord",
    type: "regular",
    metadata: null,
    externalId: null,
    ...overrides,
  };
}

/**
 * Creates a migrated in-memory SQLite database + TicketStore and registers
 * cleanup with the node:test context.
 */
async function withStore(t: { after: (fn: () => Promise<void>) => void }): Promise<{
  store: TicketStore;
  database: DatabaseConnection;
}> {
  const database = createDatabase(":memory:");
  await runMigrations(database.db);
  const store = new TicketStore(database.db);
  t.after(async () => {
    await database.close();
  });
  return { store, database };
}

// Basic persistence: counters increment, config upserts, and tickets reload.
test("store starts empty and persists configuration, tickets, and counters", async (t) => {
  const { store, database } = await withStore(t);

  assert.equal(await store.getGuildConfig("guild-1"), undefined);
  assert.equal(await store.allocateTicketNumber("guild-1"), 1);
  assert.equal(await store.allocateTicketNumber("guild-1"), 2);

  const first = makeTicket({ id: "t1", channelId: "channel-1", number: 1 });
  await store.addTicket(first);
  await store.setGuildConfig("guild-1", config);

  const reloaded = new TicketStore(database.db);
  assert.deepEqual(await reloaded.getGuildConfig("guild-1"), config);
  assert.deepEqual(await reloaded.getActiveTicketByChannel("channel-1"), first);
  assert.equal(await reloaded.allocateTicketNumber("guild-1"), 3);
});

// File-backed database: data and counters must persist across connections.
test("store data survives closing and reopening the SQLite file", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "free-hostbot-store-"));
  const databasePath = path.join(directory, "tickets.sqlite");

  const first = makeTicket({ id: "t1", channelId: "channel-1", number: 1 });
  const firstConnection = createDatabase(databasePath);
  try {
    await runMigrations(firstConnection.db);
    const store = new TicketStore(firstConnection.db);
    await store.setGuildConfig("guild-1", config);
    await store.addTicket(first);
    assert.equal(await store.allocateTicketNumber("guild-1"), 2);
  } finally {
    await firstConnection.close();
  }

  const secondConnection = createDatabase(databasePath);
  try {
    const store = new TicketStore(secondConnection.db);
    assert.deepEqual(await store.getGuildConfig("guild-1"), config);
    assert.deepEqual(await store.getTicketByChannel("channel-1"), first);
    assert.equal(await store.allocateTicketNumber("guild-1"), 3);
  } finally {
    await secondConnection.close();
    await rm(directory, { recursive: true, force: true });
  }
});

// `saveTicket`/`setGuildConfig` are upserts keyed by id/guildId.
test("store updates existing tickets and guild configurations", async (t) => {
  const { store } = await withStore(t);

  await store.setGuildConfig("guild-1", config);
  await store.setGuildConfig("guild-1", { ...config, maxOpenPerUser: 5 });
  assert.equal((await store.getGuildConfig("guild-1"))?.maxOpenPerUser, 5);

  const ticket = makeTicket({ id: "t1", channelId: "channel-1", number: 1 });
  await store.addTicket(ticket);
  await store.saveTicket({
    ...ticket,
    status: "closed",
    claimedBy: "staff-1",
    closedAt: "2026-01-02T00:00:00.000Z",
    closedBy: "staff-1",
    closeReason: "Resolved",
  });

  const saved = await store.getTicketByChannel("channel-1");
  assert.equal(saved?.status, "closed");
  assert.equal(saved?.claimedBy, "staff-1");
  assert.equal(saved?.closedAt, "2026-01-02T00:00:00.000Z");
  assert.equal(await store.getActiveTicketByChannel("channel-1"), undefined);
});

// Active-ticket query helpers and aggregate stats must respect guild/status scoping.
test("store tracks active tickets and ticket statistics", async (t) => {
  const { store } = await withStore(t);

  // guild-1: two open tickets (one claimed) and one closed ticket.
  await store.addTicket(
    makeTicket({ id: "t1", channelId: "channel-1", number: 1, claimedBy: "staff-1" }),
  );
  await store.addTicket(
    makeTicket({ id: "t2", channelId: "channel-2", number: 2, ownerId: "owner-2" }),
  );
  await store.addTicket(
    makeTicket({
      id: "t3",
      channelId: "channel-3",
      number: 3,
      status: "closed",
      closedBy: "staff-1",
      closedAt: "2026-01-02T00:00:00.000Z",
    }),
  );
  // guild-2: separate open ticket owned by the same user ID as guild-1.
  await store.addTicket(
    makeTicket({
      id: "t4",
      channelId: "channel-4",
      number: 4,
      guildId: "guild-2",
      ownerId: "owner-1",
    }),
  );

  assert.deepEqual(
    (await store.getActiveTicketsForUser("guild-1", "owner-1")).map((ticket) => ticket.id),
    ["t1"],
  );
  assert.deepEqual(
    (await store.getActiveTicketsForGuild("guild-1")).map((ticket) => ticket.id).sort(),
    ["t1", "t2"],
  );
  assert.equal(await store.getActiveTicketByChannel("channel-3"), undefined);
  assert.equal((await store.getTicketByChannel("channel-3"))?.status, "closed");
  assert.deepEqual(await store.getStats("guild-1"), {
    open: 2,
    claimed: 1,
    unclaimed: 1,
    closed: 1,
    total: 3,
  });
  assert.deepEqual(await store.getStats("guild-2"), {
    open: 1,
    claimed: 0,
    unclaimed: 1,
    closed: 0,
    total: 1,
  });
});

// Deletes are idempotent (removing a missing ticket does not throw).
test("store supports removing tickets and configurations", async (t) => {
  const { store, database } = await withStore(t);

  await store.setGuildConfig("guild-1", config);
  await store.addTicket(makeTicket({ id: "t1", channelId: "channel-1", number: 1 }));
  await store.removeTicket("t1");
  await store.removeTicket("missing");
  await store.deleteGuildConfig("guild-1");
  assert.equal(await store.getTicketByChannel("channel-1"), undefined);
  assert.equal(await store.getGuildConfig("guild-1"), undefined);

  const reloaded = new TicketStore(database.db);
  assert.equal(await reloaded.getGuildConfig("guild-1"), undefined);
  assert.deepEqual(await reloaded.getTicketsForGuild("guild-1"), []);
});

// Concurrent allocations must produce a complete, duplicate-free sequence.
test("store allocates sequential ticket numbers", async (t) => {
  const { store } = await withStore(t);

  const numbers = await Promise.all(
    Array.from({ length: 20 }, () => store.allocateTicketNumber("guild-1")),
  );
  assert.deepEqual(
    numbers.sort((a, b) => a - b),
    Array.from({ length: 20 }, (_, index) => index + 1),
  );
});

// A stale/reset counter must never hand out a number already used by a ticket.
test("store repairs stale counters and avoids existing ticket numbers", async (t) => {
  const { store } = await withStore(t);

  await store.addTicket(makeTicket({ id: "guild-1-3", channelId: "channel-3", number: 3 }));
  await store.raiseTicketCounter("guild-1", 1);
  assert.equal(await store.allocateTicketNumber("guild-1"), 4);
  assert.equal(await store.allocateTicketNumber("guild-1"), 5);

  // Raising with a lower value must not move the counter backwards.
  await store.raiseTicketCounter("guild-1", 2);
  assert.equal(await store.allocateTicketNumber("guild-1"), 6);

  // Even if a ticket exists beyond the stored counter, use max(ticket) + 1.
  await store.addTicket(makeTicket({ id: "guild-1-10", channelId: "channel-10", number: 10 }));
  assert.equal(await store.allocateTicketNumber("guild-1"), 11);

  // Missing counter rows are seeded above the highest existing ticket too.
  await store.addTicket(
    makeTicket({ id: "guild-2-7", guildId: "guild-2", channelId: "channel-7", number: 7 }),
  );
  assert.equal(await store.allocateTicketNumber("guild-2"), 8);
});

// Ticket type and JSON metadata must round-trip through SQLite.
test("store persists ticket types and metadata", async (t) => {
  const { store } = await withStore(t);

  const alert = makeTicket({
    id: "t1",
    channelId: "channel-1",
    number: 1,
    type: "security",
    metadata: {
      severity: "critical",
      server: "Test-evoker",
      findingCount: "1",
      url: "https://panel.example/radar",
      body: "Alert body",
    },
  });
  await store.addTicket(alert);
  assert.deepEqual(await store.getTicketByChannel("channel-1"), alert);

  await store.saveTicket({ ...alert, type: "regular", metadata: { severity: "low" } });
  const updated = await store.getTicketByChannel("channel-1");
  assert.equal(updated?.type, "regular");
  assert.deepEqual(updated?.metadata, { severity: "low" });
});

// Webhook idempotency lookups are scoped per guild.
test("store looks up tickets by webhook external id", async (t) => {
  const { store } = await withStore(t);

  await store.addTicket(
    makeTicket({
      id: "t1",
      channelId: "channel-1",
      number: 1,
      source: "webhook",
      externalId: "event-42",
    }),
  );
  assert.equal((await store.getTicketByExternalId("guild-1", "event-42"))?.id, "t1");
  assert.equal(await store.getTicketByExternalId("guild-2", "event-42"), undefined);
});
