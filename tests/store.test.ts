import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createDatabase, runMigrations, type DatabaseConnection } from "../src/db.js";
import { TicketStore } from "../src/store.js";
import type { GuildConfig, Ticket } from "../src/types.js";

const config: GuildConfig = {
  staffRoleId: "role-1",
  categoryId: "category-1",
  logChannelId: "log-1",
  maxOpenPerUser: 2,
};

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
    externalId: null,
    ...overrides,
  };
}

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
    assert.equal(await store.allocateTicketNumber("guild-1"), 1);
  } finally {
    await firstConnection.close();
  }

  const secondConnection = createDatabase(databasePath);
  try {
    const store = new TicketStore(secondConnection.db);
    assert.deepEqual(await store.getGuildConfig("guild-1"), config);
    assert.deepEqual(await store.getTicketByChannel("channel-1"), first);
    assert.equal(await store.allocateTicketNumber("guild-1"), 2);
  } finally {
    await secondConnection.close();
    await rm(directory, { recursive: true, force: true });
  }
});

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

test("store tracks active tickets and ticket statistics", async (t) => {
  const { store } = await withStore(t);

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
