/**
 * Built-in HTTP webhook receiver for external ticket creation.
 *
 * Exposes `POST /webhooks/tickets` with two accepted JSON formats:
 * - Radar `scan.finding` notifications (see `parseScanFinding`), and
 * - Generic ticket payloads with explicit `guildId`, `userId`, `subject`, and optional `details`.
 *
 * The receiver is intentionally unauthenticated; deployments exposed to
 * untrusted networks should restrict access with a firewall, private network,
 * or reverse proxy. Requests are validated strictly and body size is capped.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { DiscordAPIError, type Client } from "discord.js";
import { Limits, WEBHOOK_PATH } from "./constants.js";
import { UserError } from "./errors.js";
import type { TicketService } from "./service.js";
import { isSnowflake, truncateText } from "./utils.js";
import { isTicketType } from "./ticket-types.js";
import type { Ticket, TicketMetadata, TicketType } from "./types.js";

// Cap request bodies so a malformed/hostile sender cannot buffer arbitrary data.
const MAX_BODY_BYTES = 16 * 1024;
// Upper bound for caller-provided idempotency keys stored in SQLite.
const MAX_EXTERNAL_ID_LENGTH = 200;

/** Normalized ticket-creation request produced from either webhook payload format. */
export interface TicketWebhookEvent {
  guildId?: string;
  userId?: string;
  subject: string;
  details: string;
  type: TicketType;
  metadata?: TicketMetadata;
  externalId?: string;
}

/** Configuration for the HTTP receiver. */
export interface WebhookServerOptions {
  /** Network interface to bind (for example `0.0.0.0` or `127.0.0.1`). */
  host: string;
  /** TCP port to listen on. Tests pass `0` to request an ephemeral port. */
  port: number;
  /** Guild used when the payload does not identify one (for example scan findings). */
  defaultGuildId?: string | null;
  /** Member used as the ticket owner when the payload does not identify one. Defaults to the guild owner. */
  defaultUserId?: string | null;
}

/** Handle returned once the HTTP server is listening. */
export interface WebhookServer {
  readonly port: number;
  close(): Promise<void>;
}

/**
 * Error carrying the HTTP status code to return. Thrown while parsing or
 * validating a request so the top-level catch can map it to a JSON error.
 */
class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Narrows an unknown JSON value to a plain object (not null or an array). */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Returns a trimmed non-empty string, or null for missing/invalid values. */
function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Parses an optional Discord snowflake field (`guildId`/`userId`).
 * Absent/null/empty fields return undefined; anything malformed is a 400.
 */
function parseOptionalIdentity(
  value: Record<string, unknown>,
  field: "guildId" | "userId",
  label: string,
): string | undefined {
  const raw = value[field];
  if (raw === undefined || raw === null || raw === "") return undefined;
  if (typeof raw !== "string" || !isSnowflake(raw)) {
    throw new RequestError(`${field} must be a valid ${label}.`, 400);
  }
  return raw;
}

/**
 * Parses the optional idempotency key, accepting either `externalId` or `id`
 * (some radar integrations send `id`). Keys are trimmed and length-limited.
 */
function parseExternalId(value: Record<string, unknown>): string | undefined {
  const raw = value["externalId"] ?? value["id"];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > MAX_EXTERNAL_ID_LENGTH) {
    throw new RequestError(`externalId must contain 1-${MAX_EXTERNAL_ID_LENGTH} characters.`, 400);
  }
  return raw.trim();
}

/** Only http(s) links are turned into clickable transcript/ticket links. */
function isSafeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Accepts the radar/panel notification format:
 *
 * {
 *   "kind": "scan.finding",
 *   "severity": "critical",
 *   "title": "Suspicious files on Example",
 *   "body": "1 findings. Highest severity: critical.",
 *   "params": { "server": "Example", "count": 1, "severity": "critical" },
 *   "url": "https://panel.example/admin/radar"
 * }
 *
 * The title becomes the ticket subject; severity/server/count/body/link are
 * assembled into readable ticket details, capped to the app's limits.
 */
function parseScanFinding(value: Record<string, unknown>): TicketWebhookEvent {
  const rawTitle = value["title"];
  if (typeof rawTitle !== "string" || rawTitle.trim().length === 0) {
    throw new RequestError("title must contain 1-100 characters.", 400);
  }
  const title = rawTitle.trim();
  const subject = truncateText(title, Limits.Subject);

  // `params` is optional; tolerate missing/non-object values as an empty object.
  const params = isRecord(value["params"]) ? value["params"] : {};
  // Severity can live at top level or inside params; prefer the top-level value.
  const severity = optionalString(value["severity"]) ?? optionalString(params["severity"]);
  const server = optionalString(params["server"]);
  // Count may arrive as a JSON number or a numeric string; normalize to text.
  const count =
    typeof params["count"] === "number" && Number.isFinite(params["count"])
      ? String(params["count"])
      : optionalString(params["count"]);
  const body = optionalString(value["body"]);
  const rawUrl = optionalString(value["url"]);
  const url = rawUrl && isSafeHttpUrl(rawUrl) ? rawUrl : null;

  // Build markdown detail lines, skipping fields the sender did not provide.
  const lines: string[] = [];
  if (severity) lines.push(`**Severity:** ${severity}`);
  if (server) lines.push(`**Server:** ${server}`);
  if (count) lines.push(`**Findings:** ${count}`);
  if (body) {
    if (lines.length > 0) lines.push("");
    lines.push(body);
  }
  if (url) {
    if (lines.length > 0) lines.push("");
    lines.push(`[View in radar](${url})`);
  }

  // Radar findings become security-alert tickets with structured metadata so
  // they render with the dedicated security-alert embed.
  const metadata: TicketMetadata = {
    severity: severity ?? null,
    server: server ?? null,
    findingCount: count ?? null,
    url,
    body: body ?? null,
  };
  const event: TicketWebhookEvent = {
    subject,
    details: truncateText(lines.join("\n"), Limits.Details),
    type: "security",
    metadata,
  };
  // Optional routing/identity fields are only attached when present.
  const guildId = parseOptionalIdentity(value, "guildId", "Discord server ID");
  const userId = parseOptionalIdentity(value, "userId", "Discord member ID");
  const externalId = parseExternalId(value);
  if (guildId !== undefined) event.guildId = guildId;
  if (userId !== undefined) event.userId = userId;
  if (externalId !== undefined) event.externalId = externalId;
  return event;
}

/**
 * Parses any accepted webhook body into a normalized `TicketWebhookEvent`.
 *
 * A payload is treated as a radar `scan.finding` when `kind` is explicitly
 * `"scan.finding"` or when it has no `kind`/`subject` but does have a string
 * `title` (older radar notifications omitted `kind`). Everything else follows
 * the strict generic ticket schema.
 */
export function parseTicketWebhookEvent(value: unknown): TicketWebhookEvent {
  if (!isRecord(value)) {
    throw new RequestError("Request body must be a JSON object.", 400);
  }

  if (
    value["kind"] === "scan.finding" ||
    (value["kind"] === undefined &&
      value["subject"] === undefined &&
      typeof value["title"] === "string")
  ) {
    return parseScanFinding(value);
  }

  // Generic format requires explicit guild/user IDs and a non-empty subject.
  const { guildId, userId, subject, details } = value;
  if (typeof guildId !== "string" || !isSnowflake(guildId)) {
    throw new RequestError("guildId must be a valid Discord server ID.", 400);
  }
  if (typeof userId !== "string" || !isSnowflake(userId)) {
    throw new RequestError("userId must be a valid Discord member ID.", 400);
  }
  if (typeof subject !== "string" || subject.trim().length === 0 || subject.length > Limits.Subject) {
    throw new RequestError(`subject must contain 1-${Limits.Subject} characters.`, 400);
  }
  if (details !== undefined && (typeof details !== "string" || details.length > Limits.Details)) {
    throw new RequestError(`details must be a string of at most ${Limits.Details} characters.`, 400);
  }
  // Optional generic ticket type; omitted values remain regular tickets.
  const rawType = value["type"];
  let type: TicketType = "regular";
  if (rawType !== undefined && rawType !== null) {
    if (!isTicketType(rawType)) {
      throw new RequestError(
        `type must be one of: ${["regular", "security"].join(", ")}.`,
        400,
      );
    }
    type = rawType;
  }
  const externalId = parseExternalId(value);

  const event: TicketWebhookEvent = {
    guildId,
    userId,
    subject,
    details: typeof details === "string" ? details : "",
    type,
  };
  if (externalId !== undefined) event.externalId = externalId;
  return event;
}

/** Writes a small JSON response with no-store caching. */
function writeJson(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

/**
 * Reads and parses a JSON request body with a hard size limit.
 *
 * The Content-Length header is checked first (fast path), then the streaming
 * byte count is enforced so chunked requests without a length header are still
 * bounded. Invalid JSON produces a 400 error.
 */
async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const contentLength = Number(request.headers["content-length"]);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw new RequestError("Request body is too large.", 413);
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new RequestError("Request body is too large.", 413);
    }
    chunks.push(buffer);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new RequestError("Request body must contain valid JSON.", 400);
  }
}

/** Extracts a Discord API error code when the error is a DiscordAPIError. */
function apiErrorCode(error: unknown): number | null {
  return error instanceof DiscordAPIError && typeof error.code === "number" ? error.code : null;
}

/**
 * Starts the ticket webhook HTTP server and resolves once it is listening.
 *
 * Ticket creation is idempotent when `externalId` is supplied:
 * - An already-stored ticket with that key returns HTTP 200 with `duplicate: true`.
 * - Concurrent requests with the same key await the in-flight creation via
 *   `pendingEvents` instead of creating two channels. The map entry is cleared
 *   in `finally` so failed attempts can be retried.
 *
 * Status codes: 201 created, 200 duplicate, 400 bad request, 404 missing
 * guild/user, 405 wrong method, 413 body too large, 415 wrong Content-Type,
 * 422 ticket service validation error, 500 unexpected failure.
 */
export function startTicketWebhookServer(
  client: Client,
  service: TicketService,
  options: WebhookServerOptions,
): Promise<WebhookServer> {
  // In-flight creations keyed by `<guildId>:<externalId>` for request coalescing.
  const pendingEvents = new Map<string, Promise<Ticket>>();
  const server: Server = createServer((request, response) => {
    // Wrap the async handler so all rejections flow to the error mapper below.
    void (async () => {
      // Parse relative to a dummy origin because Node exposes only the path.
      const requestUrl = new URL(request.url ?? "/", "http://localhost");
      if (requestUrl.pathname !== WEBHOOK_PATH) {
        writeJson(response, 404, { error: "Not found." });
        return;
      }
      if (request.method !== "POST") {
        response.setHeader("allow", "POST");
        writeJson(response, 405, { error: "Method not allowed." });
        return;
      }
      // Allow `application/json; charset=utf-8` by checking only the media type.
      const contentType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") {
        writeJson(response, 415, { error: "Content-Type must be application/json." });
        return;
      }

      const event = parseTicketWebhookEvent(await readJsonBody(request));
      // Resolution order for guild: payload -> configured default -> the sole
      // guild the bot is in (if exactly one). Ambiguous cases error later.
      const resolvedGuildId =
        event.guildId ??
        options.defaultGuildId ??
        (client.guilds.cache.size === 1 ? (client.guilds.cache.first()?.id ?? null) : null);

      // Fast path: replay the stored ticket for an already-seen idempotency key.
      let existing: Ticket | undefined;
      if (event.externalId && resolvedGuildId) {
        existing = await service.getTicketByExternalId(resolvedGuildId, event.externalId);
      }
      if (existing) {
        writeJson(response, 200, { ticket: ticketResponse(existing), duplicate: true });
        return;
      }

      // Coalesce concurrent duplicate requests while the first is still creating.
      const pendingKey = event.externalId
        ? `${resolvedGuildId ?? ""}:${event.externalId}`
        : null;
      const pending = pendingKey ? pendingEvents.get(pendingKey) : undefined;
      if (pending) {
        const ticket = await pending;
        writeJson(response, 200, { ticket: ticketResponse(ticket), duplicate: true });
        return;
      }

      // Actual creation: resolve guild/member, then open a webhook-sourced ticket.
      const createTicket = async (): Promise<Ticket> => {
        if (!resolvedGuildId) {
          throw new RequestError(
            "guildId is required unless the receiver has a default server configured.",
            400,
          );
        }

        let guild;
        try {
          guild = await client.guilds.fetch(resolvedGuildId);
        } catch (error) {
          // Discord code 10004 = Unknown Guild.
          if (apiErrorCode(error) === 10004) {
            throw new RequestError("The specified Discord server was not found.", 404);
          }
          throw error;
        }

        // Fall back to the configured default owner, otherwise the guild owner.
        const userId = event.userId ?? options.defaultUserId ?? null;
        let member;
        try {
          member = userId ? await guild.members.fetch(userId) : await guild.fetchOwner();
        } catch (error) {
          // Discord code 10007 = Unknown Member.
          if (apiErrorCode(error) === 10007) {
            throw new RequestError("The specified user is not a member of that server.", 404);
          }
          throw error;
        }

        // Webhook tickets bypass the per-user open-ticket limit and are tagged
        // with source "webhook" so the UI shows "Opened automatically".
        return service.openTicket(guild, member, event.subject, event.details, {
          enforceUserLimit: false,
          source: "webhook",
          type: event.type,
          metadata: event.metadata ?? null,
          externalId: event.externalId ?? null,
        });
      };

      const createPromise = createTicket();
      if (pendingKey) pendingEvents.set(pendingKey, createPromise);
      try {
        const ticket = await createPromise;
        writeJson(response, 201, { ticket: ticketResponse(ticket), duplicate: false });
      } finally {
        // Only remove the entry if it still points at this promise.
        if (pendingKey && pendingEvents.get(pendingKey) === createPromise) {
          pendingEvents.delete(pendingKey);
        }
      }
    })().catch((error: unknown) => {
      // A destroyed/closed socket or already-sent response must not be written to.
      if (response.headersSent || response.destroyed) return;
      if (error instanceof RequestError) {
        writeJson(response, error.status, { error: error.message });
      } else if (error instanceof UserError) {
        // TicketService user-facing validation errors map to 422.
        writeJson(response, 422, { error: error.message });
      } else {
        console.error("[webhook] Failed to create a ticket from an event:", error);
        writeJson(response, 500, { error: "Ticket creation failed." });
      }
    });
  });

  return new Promise((resolve, reject) => {
    // Only listen failures reject the startup promise; runtime server errors are logged.
    const onError = (error: Error): void => reject(error);
    server.once("error", onError);
    server.listen(options.port, options.host, () => {
      server.off("error", onError);
      server.on("error", (error) => {
        console.error("[webhook] HTTP server error:", error);
      });
      const address = server.address();
      if (address && typeof address === "object") {
        console.log(`[webhook] Listening on ${options.host}:${address.port}${WEBHOOK_PATH}.`);
      }
      // Use the actual bound port so tests passing port 0 learn their assigned port.
      const listeningPort =
        address && typeof address === "object" ? address.port : options.port;
      resolve({
        port: listeningPort,
        close: () =>
          new Promise<void>((closeResolve, closeReject) => {
            server.close((error) => (error ? closeReject(error) : closeResolve()));
          }),
      });
    });
  });
}

/** Compact ticket representation returned in webhook JSON responses. */
function ticketResponse(ticket: Ticket): Record<string, unknown> {
  return {
    id: ticket.id,
    number: ticket.number,
    guildId: ticket.guildId,
    channelId: ticket.channelId,
    status: ticket.status,
    type: ticket.type ?? "regular",
  };
}
