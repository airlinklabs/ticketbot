/**
 * Unit tests for pure formatting/slug helpers in `src/utils.ts`.
 * These functions have no Discord or database dependencies.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTicketChannelName,
  formatTicketNumber,
  toChannelSlug,
  truncateText,
} from "../src/utils.js";

// Ticket numbers are zero-padded to four digits for display; 5+ digits stay as-is.
test("formatTicketNumber pads to four digits and keeps larger numbers", () => {
  assert.equal(formatTicketNumber(1), "0001");
  assert.equal(formatTicketNumber(42), "0042");
  assert.equal(formatTicketNumber(12345), "12345");
});

// Slugs strip accents/punctuation, collapse dashes, and enforce a max length.
test("toChannelSlug creates Discord-friendly names", () => {
  assert.equal(toChannelSlug("  Héllo, World!  "), "hello-world");
  assert.equal(toChannelSlug("Billing___Issue"), "billing___issue");
  assert.equal(toChannelSlug("A --- B"), "a-b");
  assert.equal(toChannelSlug("!!!"), "");
  assert.equal(toChannelSlug("a".repeat(200), 20), "a".repeat(20));
});

// Channel names always include the ticket number and sanitize the username.
test("buildTicketChannelName combines the ticket number and sanitized username", () => {
  assert.equal(buildTicketChannelName(7, "Jane_Doe"), "ticket-0007-jane_doe");
  assert.equal(buildTicketChannelName(12, "!!! ???"), "ticket-0012");
});

// Truncation appends an ellipsis and handles very small limits safely.
test("truncateText shortens long values with an ellipsis", () => {
  assert.equal(truncateText("hello", 10), "hello");
  assert.equal(truncateText("hello world", 8), "hello w…");
  assert.equal(truncateText("abc", 1), "a");
  assert.equal(truncateText("abc", 0), "");
});
