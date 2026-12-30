/**
 * Test-notification helpers for the ticket webhook receiver.
 *
 * This module builds a radar-style `scan.finding` payload, resolves the target
 * receiver URL from CLI flags or `.env`, and performs the HTTP request. It is
 * kept separate from `test-webhook-cli.ts` so the argument parser and payload
 * builder can be unit tested without spawning a server or process.
 */
import { DEFAULT_WEBHOOK_PORT, WEBHOOK_PATH } from "./constants.js";

/** User-supplied overrides for the test `scan.finding` notification. */
export interface TestNotificationOptions {
  title?: string;
  details?: string;
  severity?: string;
  server?: string;
  count?: number;
  url?: string;
  guildId?: string;
  userId?: string;
  externalId?: string;
}

/**
 * Radar-compatible notification payload sent to `POST /webhooks/tickets`.
 * Optional Discord routing fields are omitted rather than sent as undefined.
 */
export interface TestScanFindingPayload {
  kind: "scan.finding";
  severity: string;
  title: string;
  body: string;
  params: {
    server: string;
    count: number;
    severity: string;
  };
  url: string;
  guildId?: string;
  userId?: string;
  externalId?: string;
}

/** Fully parsed CLI request: where to send, what to send, and whether to skip. */
export interface TestWebhookRequest {
  endpoint: string;
  payload: TestScanFindingPayload;
  dryRun: boolean;
}

/** Result of the test HTTP POST, including parsed JSON when available. */
export interface TestWebhookResponse {
  ok: boolean;
  status: number;
  body: Record<string, unknown> | string | null;
}

// Sensible defaults so `npm run webhook-test` works with no arguments.
const DEFAULT_TEST_SERVER = "Test Server";
const DEFAULT_TEST_SEVERITY = "low";
const DEFAULT_TEST_URL = "https://free.hyper-krank.eu/admin/radar";

/**
 * Builds a radar-format `scan.finding` payload from optional overrides.
 * Empty/whitespace option values fall back to defaults, matching how a user
 * leaving a CLI flag blank would expect it to behave.
 */
export function buildTestScanFinding(
  options: TestNotificationOptions = {},
): TestScanFindingPayload {
  const server = options.server?.trim() || DEFAULT_TEST_SERVER;
  const severity = options.severity?.trim() || DEFAULT_TEST_SEVERITY;
  const title = options.title?.trim() || `Test finding on ${server}`;
  const body =
    options.details?.trim() ||
    "This is a test notification from `npm run webhook-test`. If you can see this ticket, webhook notifications are working.";
  const url = options.url?.trim() || DEFAULT_TEST_URL;
  const count = options.count ?? 1;

  const payload: TestScanFindingPayload = {
    kind: "scan.finding",
    severity,
    title,
    body,
    params: { server, count, severity },
    url,
  };

  // Only include optional routing fields when actually provided; the receiver
  // treats absent fields as "use defaults from environment/config".
  if (options.guildId?.trim()) payload.guildId = options.guildId.trim();
  if (options.userId?.trim()) payload.userId = options.userId.trim();
  if (options.externalId?.trim()) payload.externalId = options.externalId.trim();
  return payload;
}

/**
 * Determines the receiver URL to post to.
 *
 * An explicit `--endpoint` wins and must be a valid http(s) URL. Otherwise the
 * address is derived from `WEBHOOK_HOST`/`WEBHOOK_PORT` in `.env`. Wildcard
 * bind addresses (0.0.0.0 / ::) are converted to loopback addresses because a
 * client cannot connect to a wildcard address, and IPv6 hosts are bracketed.
 */
export function resolveTestWebhookEndpoint(
  env: NodeJS.ProcessEnv = process.env,
  override?: string,
): string {
  if (override?.trim()) {
    const url = new URL(override.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("--endpoint must be an http:// or https:// URL.");
    }
    return url.toString();
  }

  const rawHost = env["WEBHOOK_HOST"]?.trim() || "0.0.0.0";
  const host =
    rawHost === "0.0.0.0"
      ? "127.0.0.1"
      : rawHost === "::"
        ? "[::1]"
        : rawHost.includes(":") && !rawHost.startsWith("[")
          ? `[${rawHost}]`
          : rawHost;

  // Validate the configured port the same way the server does so typos report
  // a clear error here instead of producing a malformed URL.
  const rawPort = env["WEBHOOK_PORT"]?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_WEBHOOK_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("WEBHOOK_PORT must be an integer between 1 and 65535.");
  }

  return `http://${host}:${port}${WEBHOOK_PATH}`;
}

/**
 * Parses CLI flags (`webhook-test -- [options]`) into a request object.
 *
 * Value flags consume the next argument, so the parser keeps an index into
 * `args` and advances it via `nextValue()`. Unknown flags or missing values
 * throw user-facing errors that the CLI wrapper prints before exiting.
 */
export function parseTestWebhookArgs(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): TestWebhookRequest {
  const options: TestNotificationOptions = {};
  let endpointOverride: string | undefined;
  let dryRun = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? "";
    // Reads and consumes the value that follows the current flag.
    const nextValue = (): string => {
      const value = args[index + 1];
      if (value === undefined) {
        throw new Error(`${arg} requires a value.`);
      }
      index += 1;
      return value;
    };

    switch (arg) {
      case "--title":
        options.title = nextValue();
        break;
      case "--details":
        options.details = nextValue();
        break;
      case "--severity":
        options.severity = nextValue();
        break;
      case "--server":
        options.server = nextValue();
        break;
      case "--count": {
        // `--count` is numeric and must be a non-negative whole number.
        const rawCount = nextValue();
        const count = Number(rawCount);
        if (!Number.isInteger(count) || count < 0) {
          throw new Error("--count must be a non-negative integer.");
        }
        options.count = count;
        break;
      }
      case "--url":
        options.url = nextValue();
        break;
      case "--guild-id":
        options.guildId = nextValue();
        break;
      case "--user-id":
        options.userId = nextValue();
        break;
      case "--external-id":
        options.externalId = nextValue();
        break;
      case "--endpoint":
        endpointOverride = nextValue();
        break;
      case "--dry-run":
        // Boolean switch; takes no value.
        dryRun = true;
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return {
    endpoint: resolveTestWebhookEndpoint(env, endpointOverride),
    payload: buildTestScanFinding(options),
    dryRun,
  };
}

/**
 * POSTs the test payload to the receiver and normalizes the response.
 *
 * The receiver has no authentication, so only `Content-Type` is sent. JSON
 * responses are parsed into an object; plain-text/empty responses are returned
 * as a string or null so callers can still display useful diagnostics.
 */
export async function sendTestWebhookNotification(
  request: TestWebhookRequest,
): Promise<TestWebhookResponse> {
  const response = await fetch(request.endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(request.payload),
  });

  // Always read the body once; network/parse errors here should not mask the
  // HTTP status code returned above.
  const rawText = await response.text();
  let body: Record<string, unknown> | string | null = null;
  if (rawText.trim().length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      body =
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : rawText;
    } catch {
      // Non-JSON response (for example a proxy error page): keep the raw text.
      body = rawText;
    }
  }

  return { ok: response.ok, status: response.status, body };
}

/** Help text printed by `npm run webhook-test -- --help`. */
export const TEST_WEBHOOK_USAGE = `Usage: npm run webhook-test -- [options]

Sends a radar-format scan.finding notification to the running bot's webhook
receiver. Reads WEBHOOK_HOST and WEBHOOK_PORT from .env.

Options:
  --title <text>        Finding title (default: "Test finding on <server>")
  --details <text>      Notification body text
  --severity <level>    Severity value (default: "low")
  --server <name>       Affected server name (default: "Test Server")
  --count <number>      Finding count (default: 1)
  --url <url>           Radar link included in the ticket details
  --guild-id <id>       Override the default Discord server ID
  --user-id <id>        Override the ticket owner Discord user ID
  --external-id <id>    Idempotency key (reusing it returns the same ticket)
  --endpoint <url>      Override the receiver URL
  --dry-run             Print the request without sending it
  -h, --help            Show this help

Examples:
  npm run webhook-test
  npm run webhook-test -- --severity critical --server "Test-evoker"
  npm run webhook-test -- --external-id test-123 --dry-run`;
