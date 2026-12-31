/**
 * Unit tests for ticket reassignment in `TicketService`.
 *
 * These use a real migrated in-memory TicketStore plus lightweight Discord
 * fakes for the channel overwrite operations performed during reassignment.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { TextChannel, type Guild, type GuildMember } from "discord.js";
import { createDatabase, runMigrations, type DatabaseConnection } from "../src/db.js";
import { UserError } from "../src/errors.js";
import { TicketService } from "../src/service.js";
import { TicketStore } from "../src/store.js";
import type { GuildConfig, Ticket } from "../src/types.js";

const config: GuildConfig = {
  staffRoleId: "role-staff",
  categoryId: null,
  logChannelId: null,
  maxOpenPerUser: 1,
};

// Creates a migrated in-memory store for one test.
async function makeStore(t: { after: (fn: () => Promise<void>) => void }): Promise<TicketStore> {
  const database: DatabaseConnection = createDatabase(":memory:");
  await runMigrations(database.db);
  t.after(async () => {
    await database.close();
  });
  const store = new TicketStore(database.db);
  await store.setGuildConfig("guild-1", config);
  return store;
}

interface FakeChannel {
  channel: TextChannel;
  overwrites: Map<string, unknown>;
  edits: { id: string; options: Record<string, unknown>; reason?: string }[];
  deletes: { id: string; reason?: string }[];
  renames: { name: string; reason?: string }[];
}

// Uses TextChannel.prototype so `channel instanceof TextChannel` passes.
function makeChannel(existingOverwrites: string[]): FakeChannel {
  const overwrites = new Map<string, unknown>(
    existingOverwrites.map((id) => [id, { id }]),
  );
  const edits: FakeChannel["edits"] = [];
  const deletes: FakeChannel["deletes"] = [];
  const permissionOverwrites = {
    cache: overwrites,
    async edit(id: string, options: Record<string, unknown>, opts?: { reason?: string }) {
      edits.push({ id, options, ...(opts?.reason ? { reason: opts.reason } : {}) });
      overwrites.set(id, options);
    },
    async delete(id: string, reason?: string) {
      deletes.push({ id, ...(reason ? { reason } : {}) });
      overwrites.delete(id);
    },
  };
  const renames: FakeChannel["renames"] = [];
  const channel = Object.create(TextChannel.prototype) as TextChannel;
  Object.defineProperty(channel, "id", { value: "channel-1" });
  Object.defineProperty(channel, "name", { value: "ticket-0001-old-name", writable: true });
  Object.defineProperty(channel, "permissionOverwrites", { value: permissionOverwrites });
  Object.defineProperty(channel, "setName", {
    value: async (name: string, reason?: string) => {
      renames.push({ name, ...(reason ? { reason } : {}) });
      (channel as unknown as { name: string }).name = name;
      return channel;
    },
  });
  return { channel, overwrites, edits, deletes, renames };
}

function makeMember(
  id: string,
  options: { bot?: boolean; staff?: boolean; manageChannels?: boolean } = {},
): GuildMember {
  const roles = new Map<string, unknown>();
  if (options.staff) roles.set(config.staffRoleId, { id: config.staffRoleId });
  return {
    id,
    user: { bot: options.bot ?? false, tag: `${id}#0001` },
    permissions: { has: () => options.manageChannels ?? false },
    roles: { cache: roles },
  } as unknown as GuildMember;
}

function makeGuild(channel: TextChannel, members: GuildMember[]): Guild {
  const memberMap = new Map(members.map((member) => [member.id, member]));
  return {
    id: "guild-1",
    channels: {
      async fetch(id: string) {
        return id === channel.id ? channel : null;
      },
    },
    members: {
      async fetch(id: string) {
        const member = memberMap.get(id);
        if (!member) throw new Error(`Unknown member ${id}`);
        return member;
      },
    },
    client: { user: { id: "bot-1" } },
  } as unknown as Guild;
}

function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: "guild-1-1",
    guildId: "guild-1",
    channelId: "channel-1",
    messageId: null,
    ownerId: "old-owner",
    openedById: null,
    number: 1,
    subject: "Help",
    details: "",
    status: "open",
    claimedBy: null,
    createdAt: "2026-12-30T00:00:00.000Z",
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

// Standard reassignment: grant new owner, remove old owner's explicit overwrite.
test("reassignTicket transfers ownership and channel permissions", async (t) => {
  const store = await makeStore(t);
  const service = new TicketService(store, "/tmp/unused-transcripts");
  const ticket = makeTicket();
  await store.addTicket(ticket);

  const actor = makeMember("staff-1", { staff: true });
  const target = makeMember("new-owner");
  const oldOwner = makeMember("old-owner");
  const { channel, overwrites, edits, deletes } = makeChannel(["old-owner"]);
  const guild = makeGuild(channel, [actor, target, oldOwner]);

  const result = await service.reassignTicket(guild, channel.id, actor, target);

  assert.equal(result.previousOwnerId, "old-owner");
  assert.equal(result.ticket.ownerId, "new-owner");
  // Legacy row had no opener recorded, so the previous owner is kept as the
  // "opened on behalf by" context.
  assert.equal(result.ticket.openedById, "old-owner");

  const saved = await store.getTicketByChannel(channel.id);
  assert.equal(saved?.ownerId, "new-owner");
  assert.equal(saved?.openedById, "old-owner");

  assert.equal(edits.length, 1);
  assert.equal(edits[0]?.id, "new-owner");
  assert.equal(edits[0]?.options.ViewChannel, true);
  assert.equal(edits[0]?.options.SendMessages, true);
  assert.match(edits[0]?.reason ?? "", /#0001 reassigned to new-owner/);

  assert.deepEqual(deletes.map((entry) => entry.id), ["old-owner"]);
  assert.equal(overwrites.has("old-owner"), false);
  assert.equal(overwrites.has("new-owner"), true);
});

// Tickets opened on behalf of someone else preserve their original opener, and
// a previous owner who is staff keeps access to keep helping in the ticket.
test("reassignTicket preserves opener metadata and staff previous-owner access", async (t) => {
  const store = await makeStore(t);
  const service = new TicketService(store, "/tmp/unused-transcripts");
  await store.addTicket(
    makeTicket({
      ownerId: "staff-owner",
      openedById: "original-staff-opener",
    }),
  );

  const actor = makeMember("staff-1", { staff: true });
  const target = makeMember("new-owner");
  const staffOwner = makeMember("staff-owner", { manageChannels: true });
  const { channel, overwrites, edits, deletes } = makeChannel(["staff-owner"]);
  const guild = makeGuild(channel, [actor, target, staffOwner]);

  const result = await service.reassignTicket(guild, channel.id, actor, target);

  assert.equal(result.ticket.ownerId, "new-owner");
  assert.equal(result.ticket.openedById, "original-staff-opener");
  assert.equal(edits[0]?.id, "new-owner");
  // Staff owner has Manage Channels, so their explicit overwrite is retained.
  assert.equal(deletes.length, 0);
  assert.equal(overwrites.has("staff-owner"), true);
});

// Renaming keeps the ticket number prefix and sanitizes the suffix.
test("renameTicket preserves the ticket-number channel format", async (t) => {
  const store = await makeStore(t);
  const service = new TicketService(store, "/tmp/unused-transcripts");
  await store.addTicket(makeTicket());

  const owner = makeMember("old-owner");
  const { channel, renames } = makeChannel([]);
  const guild = makeGuild(channel, [owner]);

  const result = await service.renameTicket(guild, channel.id, owner, "Billing Issue");
  assert.equal(result.changed, true);
  assert.equal(result.name, "ticket-0001-billing-issue");
  assert.equal(renames.length, 1);
  assert.equal(renames[0]?.name, "ticket-0001-billing-issue");
  assert.equal(channel.name, "ticket-0001-billing-issue");

  const unchanged = await service.renameTicket(
    guild,
    channel.id,
    owner,
    "ticket-0001-billing-issue",
  );
  assert.equal(unchanged.changed, false);
  assert.equal(unchanged.name, "ticket-0001-billing-issue");

  await assert.rejects(
    () => service.renameTicket(guild, channel.id, owner, "!!!"),
    /usable letters or numbers/,
  );
});

// Validation failures must leave the stored ticket untouched.
test("reassignTicket rejects non-staff actors, bots, and unchanged owners", async (t) => {
  const store = await makeStore(t);
  const service = new TicketService(store, "/tmp/unused-transcripts");
  await store.addTicket(makeTicket());

  const nonStaff = makeMember("member-1");
  const staff = makeMember("staff-1", { staff: true });
  const target = makeMember("new-owner");
  const bot = makeMember("bot-2", { bot: true });
  const oldOwner = makeMember("old-owner");
  const { channel } = makeChannel(["old-owner"]);
  const guild = makeGuild(channel, [nonStaff, staff, target, bot, oldOwner]);

  await assert.rejects(
    () => service.reassignTicket(guild, channel.id, nonStaff, target),
    /Only support staff can reassign tickets/,
  );
  await assert.rejects(
    () => service.reassignTicket(guild, channel.id, staff, bot),
    /Tickets cannot be assigned to bots/,
  );
  await assert.rejects(
    () => service.reassignTicket(guild, channel.id, staff, oldOwner),
    /already assigned to that member/,
  );

  const unchanged = await store.getTicketByChannel(channel.id);
  assert.equal(unchanged?.ownerId, "old-owner");
});

// Closed tickets cannot be reassigned, matching other ticket management actions.
test("reassignTicket rejects closed tickets", async (t) => {
  const store = await makeStore(t);
  const service = new TicketService(store, "/tmp/unused-transcripts");
  await store.addTicket(makeTicket({ status: "closed" }));

  const staff = makeMember("staff-1", { staff: true });
  const target = makeMember("new-owner");
  const { channel } = makeChannel([]);
  const guild = makeGuild(channel, [staff, target]);

  await assert.rejects(
    () => service.reassignTicket(guild, channel.id, staff, target),
    (error: unknown) => error instanceof UserError && /already been closed/.test(error.message),
  );
});
