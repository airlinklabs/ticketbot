import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { DiscordAPIError, type Client } from "discord.js";
import { Limits, WEBHOOK_PATH } from "./constants.js";
import { UserError } from "./errors.js";
import type { TicketService } from "./service.js";
import { isSnowflake, truncateText } from "./utils.js";
import type { Ticket } from "./types.js";

const MAX_BODY_BYTES = 16 * 1024;
const MAX_EXTERNAL_ID_LENGTH = 200;

export interface TicketWebhookEvent {
  guildId?: string;
  userId?: string;
  subject: string;
  details: string;
  externalId?: string;
}

export interface WebhookServerOptions {
  host: string;
  port: number;
  secret: string;
  /** Guild used when the payload does not identify one (for example scan findings). */
  defaultGuildId?: string | null;
  /** Member used as the ticket owner when the payload does not identify one. Defaults to the guild owner. */
  defaultUserId?: string | null;
}

export interface WebhookServer {
  readonly port: number;
  close(): Promise<void>;
}

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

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

function parseExternalId(value: Record<string, unknown>): string | undefined {
  const raw = value["externalId"] ?? value["id"];
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > MAX_EXTERNAL_ID_LENGTH) {
    throw new RequestError(`externalId must contain 1-${MAX_EXTERNAL_ID_LENGTH} characters.`, 400);
  }
  return raw.trim();
}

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
 */
function parseScanFinding(value: Record<string, unknown>): TicketWebhookEvent {
  const rawTitle = value["title"];
  if (typeof rawTitle !== "string" || rawTitle.trim().length === 0) {
    throw new RequestError("title must contain 1-100 characters.", 400);
  }
  const title = rawTitle.trim();
  const subject = truncateText(title, Limits.Subject);

  const params = isRecord(value["params"]) ? value["params"] : {};
  const severity = optionalString(value["severity"]) ?? optionalString(params["severity"]);
  const server = optionalString(params["server"]);
  const count =
    typeof params["count"] === "number" && Number.isFinite(params["count"])
      ? String(params["count"])
      : optionalString(params["count"]);
  const body = optionalString(value["body"]);
  const rawUrl = optionalString(value["url"]);
  const url = rawUrl && isSafeHttpUrl(rawUrl) ? rawUrl : null;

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

  const event: TicketWebhookEvent = {
    subject,
    details: truncateText(lines.join("\n"), Limits.Details),
  };
  const guildId = parseOptionalIdentity(value, "guildId", "Discord server ID");
  const userId = parseOptionalIdentity(value, "userId", "Discord member ID");
  const externalId = parseExternalId(value);
  if (guildId !== undefined) event.guildId = guildId;
  if (userId !== undefined) event.userId = userId;
  if (externalId !== undefined) event.externalId = externalId;
  return event;
}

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
  const externalId = parseExternalId(value);

  const event: TicketWebhookEvent = {
    guildId,
    userId,
    subject,
    details: typeof details === "string" ? details : "",
  };
  if (externalId !== undefined) event.externalId = externalId;
  return event;
}

function writeJson(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function describeAuthorizationFailure(request: IncomingMessage, secret: string): string | null {
  const authorization = request.headers.authorization;
  if (typeof authorization !== "string" || authorization.trim().length === 0) {
    return "missing Authorization header";
  }

  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  if (!match) {
    return 'expected "Authorization: Bearer <secret>"';
  }

  const token = (match[1] ?? "").trim();
  const supplied = Buffer.from(token);
  const expected = Buffer.from(secret);
  if (supplied.length !== expected.length) {
    return `token length mismatch (received ${supplied.length}, expected ${expected.length})`;
  }
  if (!timingSafeEqual(supplied, expected)) {
    return "token does not match WEBHOOK_SECRET";
  }
  return null;
}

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

function apiErrorCode(error: unknown): number | null {
  return error instanceof DiscordAPIError && typeof error.code === "number" ? error.code : null;
}

export function startTicketWebhookServer(
  client: Client,
  service: TicketService,
  options: WebhookServerOptions,
): Promise<WebhookServer> {
  const pendingEvents = new Map<string, Promise<Ticket>>();
  const server: Server = createServer((request, response) => {
    void (async () => {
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
      const authorizationFailure = describeAuthorizationFailure(request, options.secret);
      if (authorizationFailure) {
        console.warn(`[webhook] Rejected unauthorized request: ${authorizationFailure}.`);
        writeJson(response, 401, { error: "Unauthorized." });
        return;
      }
      const contentType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
      if (contentType !== "application/json") {
        writeJson(response, 415, { error: "Content-Type must be application/json." });
        return;
      }

      const event = parseTicketWebhookEvent(await readJsonBody(request));
      const resolvedGuildId =
        event.guildId ??
        options.defaultGuildId ??
        (client.guilds.cache.size === 1 ? (client.guilds.cache.first()?.id ?? null) : null);

      let existing: Ticket | undefined;
      if (event.externalId && resolvedGuildId) {
        existing = await service.getTicketByExternalId(resolvedGuildId, event.externalId);
      }
      if (existing) {
        writeJson(response, 200, { ticket: ticketResponse(existing), duplicate: true });
        return;
      }

      const pendingKey = event.externalId
        ? `${resolvedGuildId ?? ""}:${event.externalId}`
        : null;
      const pending = pendingKey ? pendingEvents.get(pendingKey) : undefined;
      if (pending) {
        const ticket = await pending;
        writeJson(response, 200, { ticket: ticketResponse(ticket), duplicate: true });
        return;
      }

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
          if (apiErrorCode(error) === 10004) {
            throw new RequestError("The specified Discord server was not found.", 404);
          }
          throw error;
        }

        const userId = event.userId ?? options.defaultUserId ?? null;
        let member;
        try {
          member = userId ? await guild.members.fetch(userId) : await guild.fetchOwner();
        } catch (error) {
          if (apiErrorCode(error) === 10007) {
            throw new RequestError("The specified user is not a member of that server.", 404);
          }
          throw error;
        }

        return service.openTicket(guild, member, event.subject, event.details, {
          enforceUserLimit: false,
          source: "webhook",
          externalId: event.externalId ?? null,
        });
      };

      const createPromise = createTicket();
      if (pendingKey) pendingEvents.set(pendingKey, createPromise);
      try {
        const ticket = await createPromise;
        writeJson(response, 201, { ticket: ticketResponse(ticket), duplicate: false });
      } finally {
        if (pendingKey && pendingEvents.get(pendingKey) === createPromise) {
          pendingEvents.delete(pendingKey);
        }
      }
    })().catch((error: unknown) => {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof RequestError) {
        writeJson(response, error.status, { error: error.message });
      } else if (error instanceof UserError) {
        writeJson(response, 422, { error: error.message });
      } else {
        console.error("[webhook] Failed to create a ticket from an event:", error);
        writeJson(response, 500, { error: "Ticket creation failed." });
      }
    });
  });

  return new Promise((resolve, reject) => {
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

function ticketResponse(ticket: Ticket): Record<string, unknown> {
  return {
    id: ticket.id,
    number: ticket.number,
    guildId: ticket.guildId,
    channelId: ticket.channelId,
    status: ticket.status,
  };
}
