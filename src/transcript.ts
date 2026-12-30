/**
 * Ticket transcript capture and HTML rendering.
 *
 * Closing a ticket converts Discord messages into plain `TranscriptEntry`
 * objects, wraps them with ticket metadata, and renders a standalone dark-theme
 * HTML document. The document is posted to the log channel and optionally
 * saved to disk as a backup. Everything user-supplied is HTML-escaped, and
 * only http(s) URLs become clickable links.
 */
import type { Message, TextChannel } from "discord.js";
import { formatTicketNumber, toChannelSlug } from "./utils.js";

/** File attachment metadata captured for a transcript message. */
export interface TranscriptAttachment {
  name: string;
  url: string;
  contentType: string | null;
  size: number;
}

/** A single embed field inside a Discord embed. */
export interface TranscriptEmbedField {
  name: string;
  value: string;
  inline: boolean;
}

/** Embed contents captured for a transcript message. */
export interface TranscriptEmbed {
  title: string | null;
  description: string | null;
  url: string | null;
  fields: TranscriptEmbedField[];
}

/** Serializable snapshot of one Discord message for transcript rendering. */
export interface TranscriptEntry {
  id: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
  authorBot: boolean;
  avatarUrl: string | null;
  timestamp: string;
  editedTimestamp: string | null;
  content: string;
  attachments: TranscriptAttachment[];
  embeds: TranscriptEmbed[];
  stickers: string[];
  system: boolean;
}

/** Ticket/server metadata shown in the transcript header. */
export interface TranscriptMeta {
  guildName: string;
  guildId: string;
  channelName: string;
  ticketId: string;
  ticketNumber: number;
  subject: string;
  ownerId: string;
  ownerName: string;
  claimedByName: string | null;
  createdAt: string;
  closedAt: string;
  closedById: string;
  closedByName: string;
  closeReason: string | null;
  generatedAt: string;
  /** True when the ticket had at least `Limits.TranscriptMessages` messages. */
  limitedHistory: boolean;
}

/** Complete input to `renderTranscriptHtml`. */
export interface TranscriptData {
  meta: TranscriptMeta;
  entries: TranscriptEntry[];
}

/**
 * Converts a Discord message into the minimal serializable entry needed for
 * the transcript. Prefers guild display name, then global display name, then
 * username, so the transcript reads naturally.
 */
export function messageToTranscriptEntry(message: Message): TranscriptEntry {
  const author = message.author;
  const member = message.member;

  return {
    id: message.id,
    authorId: author.id,
    authorName: member?.displayName ?? author.globalName ?? author.username,
    authorUsername: author.username,
    authorBot: author.bot,
    // Requesting a 128px PNG keeps avatars small and consistent in the HTML.
    avatarUrl: author.displayAvatarURL({ extension: "png", size: 128 }),
    timestamp: message.createdAt.toISOString(),
    editedTimestamp: message.editedAt?.toISOString() ?? null,
    // `cleanContent` resolves mentions to readable names instead of raw IDs.
    content: message.cleanContent,
    attachments: [...message.attachments.values()].map((attachment) => ({
      name: attachment.name,
      url: attachment.url,
      contentType: attachment.contentType,
      size: attachment.size,
    })),
    embeds: message.embeds.map((embed) => ({
      title: embed.title,
      description: embed.description,
      url: embed.url,
      fields: embed.fields.map((field) => ({
        name: field.name,
        value: field.value,
        inline: field.inline ?? false,
      })),
    })),
    stickers: message.stickers.map((sticker) => sticker.name),
    system: message.system,
  };
}

/**
 * Fetches channel history oldest-first. Discord returns newest-first in pages,
 * so we page backwards with `before` and reverse the result at the end.
 */
export async function fetchTranscriptMessages(
  channel: TextChannel,
  limit: number,
): Promise<Message[]> {
  const messages: Message[] = [];
  let before: string | undefined;

  while (messages.length < limit) {
    // Discord allows at most 100 messages per fetch.
    const options: { limit: number; before?: string } = {
      limit: Math.min(100, limit - messages.length),
    };
    if (before !== undefined) options.before = before;

    const batch = await channel.messages.fetch(options);
    if (batch.size === 0) break;

    const page = [...batch.values()];
    messages.push(...page);

    // A short page means we reached the start of the channel history.
    const oldest = page[page.length - 1];
    if (oldest === undefined || batch.size < 100) break;
    before = oldest.id;
  }

  // Discord order is newest-first; sort ascending by creation time for reading.
  return messages.sort((a, b) => a.createdTimestamp - b.createdTimestamp);
}

/**
 * Builds a collision-resistant transcript filename such as
 * `transcript-0007-ticket-0007-jane-20261230T153000Z.html`, using an ASCII
 * channel slug and a UTC timestamp with colons removed for filesystem safety.
 */
export function buildTranscriptFileName(
  ticketNumber: number,
  channelName: string,
  generatedAt: Date = new Date(),
): string {
  const stamp = generatedAt.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const slug = toChannelSlug(channelName, 48) || "ticket";
  return `transcript-${formatTicketNumber(ticketNumber)}-${slug}-${stamp}.html`;
}

/** Escapes text for safe interpolation into HTML text or attribute values. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Validates that a URL is http(s) before emitting it as a link/image source.
 * Prevents `javascript:` and other unsafe schemes in user-controlled fields.
 */
function safeHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Escapes text and converts line breaks to `<br>` for HTML display. */
function formatText(value: string): string {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, "<br>");
}

/** Formats an ISO timestamp as `YYYY-MM-DD HH:MM:SS UTC`, gracefully falling back. */
function formatTimestamp(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return escapeHtml(iso);
  return `${date.toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

/** Formats a byte count using binary units (B, KB, MB). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Renders one Discord embed as HTML, omitting empty embeds entirely. */
function renderEmbed(embed: TranscriptEmbed): string {
  // Inline field styling is intentionally simple: name above value.
  const fields = embed.fields
    .map(
      (field) => `
          <div class="embed-field">
            <div class="embed-field-name">${escapeHtml(field.name)}</div>
            <div class="embed-field-value">${formatText(field.value)}</div>
          </div>`,
    )
    .join("");

  // Embed titles only become links when the URL is a safe http(s) URL.
  const safeUrl = safeHttpUrl(embed.url);
  const title = embed.title
    ? safeUrl
      ? `<a class="embed-title" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(embed.title)}</a>`
      : `<div class="embed-title">${escapeHtml(embed.title)}</div>`
    : "";

  const description = embed.description
    ? `<div class="embed-description">${formatText(embed.description)}</div>`
    : "";

  const fieldsBlock = fields ? `<div class="embed-fields">${fields}</div>` : "";

  if (!title && !description && !fieldsBlock) return "";

  return `<div class="embed">${title}${description}${fieldsBlock}</div>`;
}

/** Renders one transcript message: avatar, author header, body, embeds, extras. */
function renderEntry(entry: TranscriptEntry): string {
  // Avatar images are optional; fall back to a CSS placeholder circle.
  const avatarUrl = safeHttpUrl(entry.avatarUrl);
  const avatar = avatarUrl
    ? `<img class="avatar" src="${escapeHtml(avatarUrl)}" alt="" width="40" height="40" loading="lazy">`
    : `<div class="avatar avatar-placeholder" aria-hidden="true"></div>`;

  // Small BOT / SYSTEM badges mirror Discord's message labelling.
  const badges = [
    entry.authorBot ? `<span class="badge badge-bot">BOT</span>` : "",
    entry.system ? `<span class="badge badge-system">SYSTEM</span>` : "",
  ].join("");

  const edited = entry.editedTimestamp
    ? ` <span class="edited" title="${escapeHtml(formatTimestamp(entry.editedTimestamp))}">(edited)</span>`
    : "";

  const content = entry.content.trim()
    ? `<div class="message-content">${formatText(entry.content)}</div>`
    : "";

  const embeds = entry.embeds.map(renderEmbed).join("");

  // Attachments link to the Discord CDN when the URL is safe.
  const attachments = entry.attachments
    .map((attachment) => {
      const url = safeHttpUrl(attachment.url);
      const label = `${escapeHtml(attachment.name)} <span class="attachment-size">${formatBytes(attachment.size)}</span>`;
      return url
        ? `<a class="attachment" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : `<span class="attachment">${label}</span>`;
    })
    .join("");

  const stickers = entry.stickers
    .map((name) => `<span class="sticker">Sticker: ${escapeHtml(name)}</span>`)
    .join("");

  const extras = attachments || stickers ? `<div class="extras">${attachments}${stickers}</div>` : "";

  return `
      <article class="message${entry.authorBot ? " message-bot" : ""}" id="message-${escapeHtml(entry.id)}">
        ${avatar}
        <div class="message-main">
          <header class="message-header">
            <span class="author">${escapeHtml(entry.authorName)}</span>
            ${badges}
            <span class="username">@${escapeHtml(entry.authorUsername)}</span>
            <time class="timestamp" datetime="${escapeHtml(entry.timestamp)}">${escapeHtml(formatTimestamp(entry.timestamp))}</time>${edited}
          </header>
          ${content}
          ${embeds}
          ${extras}
        </div>
      </article>`;
}

/**
 * Embedded CSS for the self-contained transcript. Uses a dark Discord-like
 * palette, responsive grid for metadata, and a mobile breakpoint.
 */
const STYLES = `
:root {
  color-scheme: dark;
  --bg: #111318;
  --panel: #181b22;
  --panel-2: #1f232c;
  --border: #2c313c;
  --text: #e6e9ef;
  --muted: #9aa3b2;
  --accent: #7c8cff;
  --danger: #f2777a;
  --bot: #8ab4f8;
}
* { box-sizing: border-box; }
html { background: var(--bg); }
body {
  margin: 0;
  color: var(--text);
  font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  background: radial-gradient(1200px 500px at 50% -10%, #232944 0%, var(--bg) 60%);
}
a { color: var(--accent); text-decoration: none; overflow-wrap: anywhere; }
a:hover { text-decoration: underline; }
.transcript { max-width: 960px; margin: 0 auto; padding: 32px 18px 48px; }
.ticket-header {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 14px;
  padding: 24px;
  margin-bottom: 22px;
}
.eyebrow { margin: 0 0 6px; color: var(--muted); font-size: 12px; letter-spacing: .08em; text-transform: uppercase; }
h1 { margin: 0; font-size: 26px; line-height: 1.2; }
.subject { margin: 8px 0 20px; color: #c9d0dc; font-size: 17px; overflow-wrap: anywhere; }
.meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 12px 20px;
  margin: 0;
}
.meta-grid div { min-width: 0; }
.meta-grid dt { color: var(--muted); font-size: 11px; letter-spacing: .07em; text-transform: uppercase; margin-bottom: 2px; }
.meta-grid dd { margin: 0; overflow-wrap: anywhere; }
.close-reason {
  margin-top: 18px;
  padding: 12px 14px;
  border-left: 3px solid var(--danger);
  background: rgba(242, 119, 122, .08);
  border-radius: 0 8px 8px 0;
  overflow-wrap: anywhere;
}
.close-reason strong { display: block; color: #ffc2c4; font-size: 12px; letter-spacing: .06em; text-transform: uppercase; margin-bottom: 2px; }
.messages-heading { display: flex; align-items: baseline; gap: 10px; margin: 0 4px 10px; }
.messages-heading h2 { margin: 0; font-size: 17px; }
.messages-heading span { color: var(--muted); font-size: 13px; }
.messages { display: flex; flex-direction: column; gap: 10px; }
.message {
  display: flex;
  gap: 12px;
  padding: 14px 16px;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 12px;
}
.avatar { flex: 0 0 40px; width: 40px; height: 40px; border-radius: 50%; background: var(--panel-2); object-fit: cover; }
.message-main { min-width: 0; flex: 1; }
.message-header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; margin-bottom: 3px; }
.author { font-weight: 700; overflow-wrap: anywhere; }
.message-bot .author { color: var(--bot); }
.username, .timestamp, .edited { color: var(--muted); font-size: 12px; }
.badge { border-radius: 4px; padding: 0 5px; font-size: 10px; font-weight: 700; letter-spacing: .04em; line-height: 16px; }
.badge-bot { background: #1e3a5f; color: #a9c8ff; }
.badge-system { background: #3a3320; color: #f5d68a; }
.message-content { overflow-wrap: anywhere; }
.embed {
  margin-top: 8px;
  padding: 10px 12px;
  background: var(--panel-2);
  border-left: 3px solid var(--accent);
  border-radius: 0 8px 8px 0;
  max-width: 560px;
}
.embed-title { display: block; font-weight: 700; margin-bottom: 4px; color: var(--text); }
.embed-description { color: #c9d0dc; overflow-wrap: anywhere; }
.embed-fields { display: grid; gap: 6px; margin-top: 8px; }
.embed-field-name { font-size: 12px; font-weight: 700; color: #d7dce6; }
.embed-field-value { color: #c9d0dc; font-size: 14px; overflow-wrap: anywhere; }
.extras { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.attachment, .sticker {
  display: inline-block;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--panel-2);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.attachment-size { color: var(--muted); font-size: 11px; }
.empty { color: var(--muted); padding: 20px; text-align: center; border: 1px dashed var(--border); border-radius: 12px; }
.transcript-footer { margin-top: 24px; color: var(--muted); font-size: 12px; text-align: center; }
@media (max-width: 560px) {
  .transcript { padding: 16px 10px 32px; }
  .ticket-header { padding: 18px; }
  .message { padding: 12px; gap: 9px; }
  .avatar { flex-basis: 32px; width: 32px; height: 32px; }
}
`;

/**
 * Renders a complete, self-contained transcript HTML document.
 * All metadata and message fields are escaped; the CSS is inlined so the HTML
 * works as a Discord attachment or standalone saved file.
 */
export function renderTranscriptHtml(data: TranscriptData): string {
  const { meta, entries } = data;
  const title = `Ticket #${formatTicketNumber(meta.ticketNumber)} — ${meta.subject}`;
  const closedBy = `${meta.closedByName} (${meta.closedById})`;
  // Close reason block is optional (closing without a reason omits it).
  const closeReason = meta.closeReason
    ? `<div class="close-reason"><strong>Reason for closing</strong>${formatText(meta.closeReason)}</div>`
    : "";

  const messageHtml =
    entries.length > 0
      ? entries.map(renderEntry).join("")
      : `<div class="empty">No messages were recorded in this ticket.</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="generator" content="free-hostbot">
  <title>${escapeHtml(title)}</title>
  <style>${STYLES}</style>
</head>
<body>
  <main class="transcript">
    <header class="ticket-header">
      <p class="eyebrow">${escapeHtml(meta.guildName)} · Ticket Transcript</p>
      <h1>Ticket #${formatTicketNumber(meta.ticketNumber)}</h1>
      <p class="subject">${escapeHtml(meta.subject)}</p>
      <dl class="meta-grid">
        <div><dt>Ticket ID</dt><dd>${escapeHtml(meta.ticketId)}</dd></div>
        <div><dt>Channel</dt><dd>#${escapeHtml(meta.channelName)}</dd></div>
        <div><dt>Opened by</dt><dd>${escapeHtml(meta.ownerName)} (${escapeHtml(meta.ownerId)})</dd></div>
        <div><dt>Opened at</dt><dd>${escapeHtml(formatTimestamp(meta.createdAt))}</dd></div>
        <div><dt>Claimed by</dt><dd>${escapeHtml(meta.claimedByName ?? "Unclaimed")}</dd></div>
        <div><dt>Closed by</dt><dd>${escapeHtml(closedBy)}</dd></div>
        <div><dt>Closed at</dt><dd>${escapeHtml(formatTimestamp(meta.closedAt))}</dd></div>
        <div><dt>Messages</dt><dd>${entries.length}</dd></div>
      </dl>
      ${closeReason}
    </header>

    <section aria-label="Messages">
      <div class="messages-heading">
        <h2>Conversation</h2>
        <span>${entries.length} ${entries.length === 1 ? "message" : "messages"}${meta.limitedHistory ? " · limited to newest messages" : ""}</span>
      </div>
      <div class="messages">${messageHtml}
      </div>
    </section>

    <footer class="transcript-footer">
      Transcript generated ${escapeHtml(formatTimestamp(meta.generatedAt))} by free-hostbot.
    </footer>
  </main>
</body>
</html>
`;
}
