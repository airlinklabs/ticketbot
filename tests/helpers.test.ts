import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildTicketChannelName,
  formatTicketNumber,
  toChannelSlug,
  truncateText,
} from "../src/utils.js";

test("formatTicketNumber pads to four digits and keeps larger numbers", () => {
  assert.equal(formatTicketNumber(1), "0001");
  assert.equal(formatTicketNumber(42), "0042");
  assert.equal(formatTicketNumber(12345), "12345");
});

test("toChannelSlug creates Discord-friendly names", () => {
  assert.equal(toChannelSlug("  Héllo, World!  "), "hello-world");
  assert.equal(toChannelSlug("Billing___Issue"), "billing___issue");
  assert.equal(toChannelSlug("A --- B"), "a-b");
  assert.equal(toChannelSlug("!!!"), "");
  assert.equal(toChannelSlug("a".repeat(200), 20), "a".repeat(20));
});

test("buildTicketChannelName combines the ticket number and sanitized username", () => {
  assert.equal(buildTicketChannelName(7, "Jane_Doe"), "ticket-0007-jane_doe");
  assert.equal(buildTicketChannelName(12, "!!! ???"), "ticket-0012");
});

test("truncateText shortens long values with an ellipsis", () => {
  assert.equal(truncateText("hello", 10), "hello");
  assert.equal(truncateText("hello world", 8), "hello w…");
  assert.equal(truncateText("abc", 1), "a");
  assert.equal(truncateText("abc", 0), "");
});
