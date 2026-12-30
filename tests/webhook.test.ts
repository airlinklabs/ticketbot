import assert from "node:assert/strict";
import { Client, Collection } from "discord.js";
import { test } from "node:test";
import { TicketService } from "../src/service.js";
import type { TicketStore } from "../src/store.js";
import type { Ticket } from "../src/types.js";
import { parseTicketWebhookEvent, startTicketWebhookServer } from "../src/webhook.js";

const scanFindingPayload = {
  kind: "scan.finding",
  severity: "critical",
  title: "Suspicious files on Test-evoker",
  body: "1 findings. Highest severity: critical.",
  params: {
    server: "Test-evoker",
    count: 1,
    severity: "critical",
  },
  url: "https://free.hyper-krank.eu/admin/radar",
};

test("webhook event parser validates and normalizes ticket input", () => {
  assert.deepEqual(
    parseTicketWebhookEvent({
      guildId: "123456789012345678",
      userId: "234567890123456789",
      subject: "  Help needed  ",
      externalId: " event-42 ",
    }),
    {
      guildId: "123456789012345678",
      userId: "234567890123456789",
      subject: "  Help needed  ",
      details: "",
      externalId: "event-42",
    },
  );
});

test("webhook event parser rejects invalid identities and fields", () => {
  assert.throws(
    () => parseTicketWebhookEvent({ guildId: "guild", userId: "user", subject: "Help" }),
    /valid Discord server ID/,
  );
  assert.throws(
    () =>
      parseTicketWebhookEvent({
        guildId: "123456789012345678",
        userId: "234567890123456789",
        subject: " ",
      }),
    /subject must contain/,
  );
  assert.throws(
    () =>
      parseTicketWebhookEvent({
        guildId: "123456789012345678",
        userId: "234567890123456789",
        subject: "Help",
        details: 42,
      }),
    /details must be a string/,
  );
});

test("webhook event parser accepts radar scan.finding notifications", () => {
  const event = parseTicketWebhookEvent(scanFindingPayload);
  assert.equal(event.subject, "Suspicious files on Test-evoker");
  assert.equal(event.guildId, undefined);
  assert.equal(event.userId, undefined);
  assert.match(event.details ?? "", /\*\*Severity:\*\* critical/);
  assert.match(event.details ?? "", /\*\*Server:\*\* Test-evoker/);
  assert.match(event.details ?? "", /\*\*Findings:\*\* 1/);
  assert.match(event.details ?? "", /1 findings\. Highest severity: critical\./);
  assert.match(event.details ?? "", /\[View in radar\]\(https:\/\/free\.hyper-krank\.eu\/admin\/radar\)/);
});

test("scan.finding parser rejects missing titles and skips unsafe links", () => {
  assert.throws(
    () => parseTicketWebhookEvent({ kind: "scan.finding", body: "No title" }),
    /title must contain/,
  );
  const event = parseTicketWebhookEvent({
    ...scanFindingPayload,
    url: "javascript:alert(1)",
  });
  assert.doesNotMatch(event.details ?? "", /javascript:/);
});

test("webhook receiver creates a ticket from a scan.finding payload", async () => {
  const guildId = "123456789012345678";
  const ownerId = "692104910229078066";
  const fakeGuild = {
    id: guildId,
    members: {
      fetch: async (id: string) => ({ id, user: { username: "owner" } }),
    },
    fetchOwner: async () => ({ id: ownerId, user: { username: "owner" } }),
  };
  const fakeClient = {
    guilds: {
      cache: new Collection([[guildId, fakeGuild]]),
      fetch: async (id: string) => {
        if (id !== guildId) throw new Error("unexpected guild");
        return fakeGuild;
      },
    },
  } as unknown as Client;

  let captured:
    | {
        ownerId: string;
        subject: string;
        details: string;
        enforceUserLimit: boolean | undefined;
        source: string | undefined;
      }
    | null = null;
  const fakeService = {
    getTicketByExternalId: () => undefined,
    openTicket: async (
      guild: { id: string },
      member: { id: string },
      subject: string,
      details: string,
      options?: { enforceUserLimit?: boolean; source?: string },
    ): Promise<Ticket> => {
      captured = {
        ownerId: member.id,
        subject,
        details,
        enforceUserLimit: options?.enforceUserLimit,
        source: options?.source,
      };
      return {
        id: `${guild.id}-1`,
        guildId: guild.id,
        channelId: "channel-1",
        messageId: null,
        ownerId: member.id,
        number: 1,
        subject,
        details,
        status: "open",
        claimedBy: null,
        createdAt: new Date().toISOString(),
        closedAt: null,
        closedBy: null,
        closeReason: null,
      };
    },
  } as unknown as TicketService;

  const receiver = await startTicketWebhookServer(fakeClient, fakeService, {
    host: "127.0.0.1",
    port: 0,
    secret: "test-secret",
  });

  try {
    const response = await fetch(`http://127.0.0.1:${receiver.port}/webhooks/tickets`, {
      method: "POST",
      headers: {
        authorization: "Bearer test-secret",
        "content-type": "application/json",
      },
      body: JSON.stringify(scanFindingPayload),
    });
    assert.equal(response.status, 201);
    const body = (await response.json()) as { ticket: { channelId: string }; duplicate: boolean };
    assert.equal(body.ticket.channelId, "channel-1");
    assert.equal(body.duplicate, false);
    assert.equal(captured?.ownerId, ownerId);
    assert.equal(captured?.subject, "Suspicious files on Test-evoker");
    assert.equal(captured?.enforceUserLimit, false);
    assert.equal(captured?.source, "webhook");
    assert.match(captured?.details ?? "", /\*\*Server:\*\* Test-evoker/);
  } finally {
    await receiver.close();
  }
});

test("webhook receiver requires the bearer secret", async () => {
  const client = new Client({ intents: [] });
  const service = new TicketService({} as unknown as TicketStore, "/tmp");
  const receiver = await startTicketWebhookServer(client, service, {
    host: "127.0.0.1",
    port: 0,
    secret: "test-secret",
  });

  try {
    const response = await fetch(`http://127.0.0.1:${receiver.port}/webhooks/tickets`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 401);
  } finally {
    await receiver.close();
    client.destroy();
  }
});

test("webhook receiver accepts a case-insensitive bearer scheme", async () => {
  const client = new Client({ intents: [] });
  const service = new TicketService({} as unknown as TicketStore, "/tmp");
  const receiver = await startTicketWebhookServer(client, service, {
    host: "127.0.0.1",
    port: 0,
    secret: "test-secret",
  });

  try {
    const response = await fetch(`http://127.0.0.1:${receiver.port}/webhooks/tickets`, {
      method: "POST",
      headers: {
        authorization: "bearer test-secret",
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });
    // Auth passed; the missing guildId is rejected by payload validation.
    assert.equal(response.status, 400);
  } finally {
    await receiver.close();
    client.destroy();
  }
});
