/**
 * Unit tests for transcript HTML rendering, filename generation, and escaping.
 * Fixtures intentionally contain HTML/XSS-looking strings to verify escaping.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTranscriptFileName,
  escapeHtml,
  renderTranscriptHtml,
  type TranscriptData,
  type TranscriptEntry,
} from "../src/transcript.js";

/** Builds one transcript message entry with representative defaults. */
function makeEntry(overrides: Partial<TranscriptEntry> = {}): TranscriptEntry {
  return {
    id: "100",
    authorId: "user-1",
    authorName: "Alice <Admin>",
    authorUsername: "alice",
    authorBot: false,
    avatarUrl: "https://cdn.discordapp.com/avatars/1/abc.png",
    timestamp: "2026-12-29T15:00:00.000Z",
    editedTimestamp: null,
    content: "Hello & welcome!",
    attachments: [],
    embeds: [],
    stickers: [],
    system: false,
    ...overrides,
  };
}

/** Wraps entries in full transcript metadata, including HTML-sensitive text. */
function makeData(entries: TranscriptEntry[] = [makeEntry()]): TranscriptData {
  return {
    meta: {
      guildName: "Test <Guild>",
      guildId: "guild-1",
      channelName: "ticket-0007-help",
      ticketId: "guild-1-7",
      ticketNumber: 7,
      subject: "Can't log in <script>alert(1)</script>",
      ownerId: "user-1",
      ownerName: "Alice <Admin>",
      claimedByName: "Bob & Co",
      createdAt: "2026-12-29T14:00:00.000Z",
      closedAt: "2026-12-29T15:05:00.000Z",
      closedById: "staff-1",
      closedByName: "Bob",
      closeReason: "Resolved <b>nicely</b> & quickly",
      generatedAt: "2026-12-29T15:05:00.000Z",
      limitedHistory: false,
    },
    entries,
  };
}

// All five HTML-sensitive characters must be entity-encoded.
test("escapeHtml escapes all HTML-sensitive characters", () => {
  assert.equal(
    escapeHtml(`<a href="x" data-y='z'>&</a>`),
    "&lt;a href=&quot;x&quot; data-y=&#39;z&#39;&gt;&amp;&lt;/a&gt;",
  );
});

// An empty ticket still produces a valid document with metadata + empty state.
test("renderTranscriptHtml renders metadata and an empty state", () => {
  const html = renderTranscriptHtml(makeData([]));

  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<title>Ticket #0007 — Can&#39;t log in &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/title>/);
  assert.ok(html.includes("No messages were recorded in this ticket."));
  assert.ok(html.includes("2026-12-29 14:00:00 UTC"));
  assert.ok(html.includes("Test &lt;Guild&gt; · Ticket Transcript"));
  assert.equal(html.includes("<script>alert(1)</script>"), false);
});

// User-provided content, embed fields, stickers, and unsafe URLs are escaped/filtered.
test("renderTranscriptHtml escapes user content, embeds, stickers, and unsafe URLs", () => {
  const entry = makeEntry({
    content: "<script>alert('xss')</script>\nSecond line & more",
    editedTimestamp: "2026-12-29T15:01:00.000Z",
    attachments: [
      {
        name: "<img src=x onerror=alert(1)>.png",
        url: "javascript:alert(1)",
        contentType: "image/png",
        size: 2048,
      },
      {
        name: "notes.txt",
        url: "https://cdn.example.com/notes.txt?x=1&y=2",
        contentType: "text/plain",
        size: 512,
      },
    ],
    embeds: [
      {
        title: "<b>Embed title</b>",
        description: "<script>embed()</script>\nline two",
        url: "javascript:alert(2)",
        fields: [{ name: "<i>Field</i>", value: "value & <tag>", inline: true }],
      },
      {
        title: "Safe link",
        description: null,
        url: "https://example.com/path?a=1&b=2",
        fields: [],
      },
    ],
    stickers: ["<Bold Sticker>"],
  });

  const html = renderTranscriptHtml(makeData([entry]));

  assert.equal(html.includes("<script>alert"), false);
  assert.equal(html.includes("<script>embed"), false);
  assert.equal(html.includes("<img src=x"), false);
  assert.equal(html.includes("javascript:alert"), false);
  assert.ok(html.includes("&lt;script&gt;alert(&#39;xss&#39;)&lt;/script&gt;<br>Second line &amp; more"));
  assert.ok(html.includes("Alice &lt;Admin&gt;"));
  assert.ok(html.includes("(edited)"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;.png"));
  assert.ok(html.includes("2.0 KB"));
  assert.ok(html.includes("512 B"));
  assert.ok(html.includes('href="https://cdn.example.com/notes.txt?x=1&amp;y=2"'));
  assert.ok(html.includes("&lt;b&gt;Embed title&lt;/b&gt;"));
  assert.ok(html.includes("&lt;script&gt;embed()&lt;/script&gt;<br>line two"));
  assert.ok(html.includes("&lt;i&gt;Field&lt;/i&gt;"));
  assert.ok(html.includes("value &amp; &lt;tag&gt;"));
  assert.ok(html.includes('href="https://example.com/path?a=1&amp;b=2"'));
  assert.ok(html.includes("Sticker: &lt;Bold Sticker&gt;"));
  assert.ok(html.includes("Resolved &lt;b&gt;nicely&lt;/b&gt; &amp; quickly"));
});

// Bot/system badges appear and empty message bodies omit the content wrapper.
test("renderTranscriptHtml marks bot messages and limited history", () => {
  const data = makeData([makeEntry({ authorBot: true, system: true, content: "" })]);
  data.meta.limitedHistory = true;

  const html = renderTranscriptHtml(data);

  assert.ok(html.includes("BOT"));
  assert.ok(html.includes("SYSTEM"));
  assert.ok(html.includes("limited to newest messages"));
  assert.equal(html.includes('<div class="message-content">'), false);
});

// Filenames use padded numbers, ASCII slugs, and colon-free UTC timestamps.
test("buildTranscriptFileName creates a deterministic, filesystem-safe name", () => {
  const date = new Date("2026-12-29T15:45:00.000Z");
  assert.equal(
    buildTranscriptFileName(7, "Ticket-0007 Help!!", date),
    "transcript-0007-ticket-0007-help-20261229T154500Z.html",
  );
  assert.equal(
    buildTranscriptFileName(12345, "!!!", date),
    "transcript-12345-ticket-20261229T154500Z.html",
  );
});
