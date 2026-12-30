/**
 * Tests for webhook payload parsing and the HTTP receiver.
 * Receiver tests boot the real HTTP server on an ephemeral port with stubbed
 * Discord client/service objects so no network/Discord access is needed.
 */
import assert from "node:assert/strict";
import { Client, Collection } from "discord.js";
import { test } from "node:test";
import { TicketService } from "../src/service.js";
import type { TicketStore } from "../src/store.js";
import type { Ticket } from "../src/types.js";
import { parseTicketWebhookEvent, startTicketWebhookServer } from "../src/webhook.js";

// Representative radar notification used by parser and receiver tests.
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

// Generic ticket payloads normalize optional fields and trim external IDs.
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
      type: "regular",
      externalId: "event-42",
    },
  );
});

// Malformed IDs, blank subjects, and non-string details produce validation errors.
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

// Radar scan.findings map title->subject and compose readable details.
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
  assert.equal(event.type, "security");
  assert.deepEqual(event.metadata, {
    severity: "critical",
    server: "Test-evoker",
    findingCount: "1",
    url: "https://free.hyper-krank.eu/admin/radar",
    body: "1 findings. Highest severity: critical.",
  });
});

// Generic payloads can request a known ticket type and reject unknown ones.
test("generic webhook payload accepts known ticket types and rejects invalid types", () => {
  const base = {
    guildId: "123456789012345678",
    userId: "234567890123456789",
    subject: "Security review",
  };
  assert.equal(parseTicketWebhookEvent({ ...base, type: "security" }).type, "security");
  assert.throws(
    () => parseTicketWebhookEvent({ ...base, type: "unknown" }),
    /type must be one of/,
  );
});

// Titles are required and non-http(s) URLs are dropped from details.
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

// End-to-end receiver flow: HTTP POST -> parse -> resolve guild/owner -> openTicket.
test("webhook receiver creates a ticket from a scan.finding payload", async () => {
  const guildId = "123456789012345678";
  const ownerId = "692104910229078066";
  // Minimal Discord client stubs: one cached guild whose owner is the default user.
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

  // Capture the arguments passed from the webhook layer into TicketService.
  let captured:
    | {
        ownerId: string;
        subject: string;
        details: string;
        enforceUserLimit: boolean | undefined;
        source: string | undefined;
        type: string | undefined;
        metadata: unknown;
      }
    | null = null;
  const fakeService = {
    getTicketByExternalId: () => undefined,
    openTicket: async (
      guild: { id: string },
      member: { id: string },
      subject: string,
      details: string,
      options?: { enforceUserLimit?: boolean; source?: string; type?: string; metadata?: unknown },
    ): Promise<Ticket> => {
      captured = {
        ownerId: member.id,
        subject,
        details,
        enforceUserLimit: options?.enforceUserLimit,
        source: options?.source,
        type: options?.type,
        metadata: options?.metadata,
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
        type: "security",
      };
    },
  } as unknown as TicketService;

  // Port 0 asks the OS for an ephemeral port to avoid conflicts in CI/tests.
  const receiver = await startTicketWebhookServer(fakeClient, fakeService, {
    host: "127.0.0.1",
    port: 0,
  });

  try {
    // No Authorization header: the receiver is intentionally unauthenticated.
    const response = await fetch(`http://127.0.0.1:${receiver.port}/webhooks/tickets`, {
      method: "POST",
      headers: {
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
    assert.equal(captured?.type, "security");
    assert.equal((captured?.metadata as { server?: string }).server, "Test-evoker");
    assert.match(captured?.details ?? "", /\*\*Server:\*\* Test-evoker/);
  } finally {
    await receiver.close();
  }
});


