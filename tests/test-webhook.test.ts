/**
 * Tests for the `webhook-test` CLI helpers: payload construction, endpoint
 * resolution, argument parsing, and the actual HTTP send (against a local
 * throwaway server).
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import {
  buildTestScanFinding,
  parseTestWebhookArgs,
  resolveTestWebhookEndpoint,
  sendTestWebhookNotification,
} from "../src/test-webhook.js";
import { parseTicketWebhookEvent } from "../src/webhook.js";

// The generated test payload must round-trip through the receiver's parser.
test("test scan finding payload matches radar format and parses as a ticket event", () => {
  const payload = buildTestScanFinding({
    server: "Test-evoker",
    severity: "critical",
    count: 3,
    url: "https://panel.example/admin/radar",
    externalId: "test-123",
  });

  assert.equal(payload.kind, "scan.finding");
  assert.equal(payload.title, "Test finding on Test-evoker");
  assert.equal(payload.severity, "critical");
  assert.deepEqual(payload.params, {
    server: "Test-evoker",
    count: 3,
    severity: "critical",
  });
  assert.equal(payload.url, "https://panel.example/admin/radar");
  assert.equal(payload.externalId, "test-123");

  const event = parseTicketWebhookEvent(payload);
  assert.equal(event.subject, "Test finding on Test-evoker");
  assert.equal(event.type, "security");
  assert.equal(event.externalId, "test-123");
  assert.match(event.details, /\*\*Severity:\*\* critical/);
  assert.match(event.details, /\*\*Server:\*\* Test-evoker/);
  assert.match(event.details, /\*\*Findings:\*\* 3/);
  assert.match(event.details, /\[View in radar\]\(https:\/\/panel\.example\/admin\/radar\)/);
});

// Wildcard bind hosts map to loopback addresses clients can actually connect to.
test("test webhook endpoint uses localhost for wildcard bind addresses", () => {
  assert.equal(
    resolveTestWebhookEndpoint({ WEBHOOK_HOST: "0.0.0.0", WEBHOOK_PORT: "3001" }),
    "http://127.0.0.1:3001/webhooks/tickets",
  );
  assert.equal(
    resolveTestWebhookEndpoint({ WEBHOOK_HOST: "::", WEBHOOK_PORT: "25575" }),
    "http://[::1]:25575/webhooks/tickets",
  );
  assert.equal(
    resolveTestWebhookEndpoint({ WEBHOOK_HOST: "bot.local", WEBHOOK_PORT: "8080" }),
    "http://bot.local:8080/webhooks/tickets",
  );
  assert.equal(
    resolveTestWebhookEndpoint({}, "http://localhost:4000/custom"),
    "http://localhost:4000/custom",
  );
  assert.equal(resolveTestWebhookEndpoint({}), "http://127.0.0.1:3001/webhooks/tickets");
});

// All supported CLI flags map into the request object; bad values throw.
test("test webhook argument parser supports notification options and dry runs", () => {
  // Point the CLI parser at the ephemeral test server port.
  const request = parseTestWebhookArgs([
      "--title",
      "Custom title",
      "--details",
      "Custom body",
      "--severity",
      "high",
      "--server",
      "Prod",
      "--count",
      "2",
      "--url",
      "https://panel.example/radar",
      "--guild-id",
      "123456789012345678",
      "--user-id",
      "234567890123456789",
      "--external-id",
      "test-run-1",
      "--endpoint",
      "http://localhost:3001/webhooks/tickets",
      "--dry-run",
  ]);

  assert.equal(request.dryRun, true);
  assert.equal(request.endpoint, "http://localhost:3001/webhooks/tickets");
  assert.deepEqual(request.payload, {
    kind: "scan.finding",
    severity: "high",
    title: "Custom title",
    body: "Custom body",
    params: { server: "Prod", count: 2, severity: "high" },
    url: "https://panel.example/radar",
    guildId: "123456789012345678",
    userId: "234567890123456789",
    externalId: "test-run-1",
  });

  assert.throws(
    () => parseTestWebhookArgs(["--count", "nope"]),
    /--count must be a non-negative integer/,
  );
  assert.throws(() => parseTestWebhookArgs(["--unknown"]), /Unknown option/);
});

// The sender must POST JSON with no Authorization header and parse the response.
test("test webhook sender posts JSON without an Authorization header", async (t) => {
  // Capture what the test server actually received.
  let capturedAuthorization: string | undefined;
  let capturedContentType: string | undefined;
  let capturedBody = "";

  const server = createServer((request, response) => {
    capturedAuthorization = request.headers.authorization;
    capturedContentType = request.headers["content-type"];
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      capturedBody += chunk;
    });
    request.on("end", () => {
      response.writeHead(201, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          ticket: {
            id: "guild-1-1",
            number: 1,
            guildId: "123456789012345678",
            channelId: "channel-1",
            status: "open",
          },
          duplicate: false,
        }),
      );
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );

  const address = server.address();
  assert.ok(address && typeof address === "object");
  // Point the CLI parser at the ephemeral test server port.
  const request = parseTestWebhookArgs(
    ["--server", "Demo", "--external-id", "test-send"],
    {
      WEBHOOK_HOST: "127.0.0.1",
      WEBHOOK_PORT: String(address.port),
    },
  );

  const result = await sendTestWebhookNotification(request);
  assert.equal(result.ok, true);
  assert.equal(result.status, 201);
  // The receiver is unauthenticated, so no Authorization header should be sent.
  assert.equal(capturedAuthorization, undefined);
  assert.equal(capturedContentType, "application/json");
  assert.deepEqual(JSON.parse(capturedBody), request.payload);
  assert.equal(
    (result.body as { ticket: { channelId: string } }).ticket.channelId,
    "channel-1",
  );
});
