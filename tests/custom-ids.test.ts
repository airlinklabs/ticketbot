/**
 * Tests for component custom ID normalization.
 * Legacy `ticket:*` IDs from panels/messages posted before the rename must map
 * to their current `ticket-button:*`/`ticket-modal:*` equivalents.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CustomIds,
  LegacyCustomIds,
  normalizeCustomId,
} from "../src/constants.js";

test("normalizeCustomId maps every legacy component ID to its current ID", () => {
  assert.equal(normalizeCustomId(LegacyCustomIds.OpenButton), CustomIds.OpenButton);
  assert.equal(normalizeCustomId(LegacyCustomIds.OpenModal), CustomIds.OpenModal);
  assert.equal(normalizeCustomId(LegacyCustomIds.ClaimButton), CustomIds.ClaimButton);
  assert.equal(normalizeCustomId(LegacyCustomIds.CloseButton), CustomIds.CloseButton);
  assert.equal(normalizeCustomId(LegacyCustomIds.CloseModal), CustomIds.CloseModal);
});

test("normalizeCustomId leaves current and unknown IDs unchanged", () => {
  assert.equal(normalizeCustomId(CustomIds.OpenButton), CustomIds.OpenButton);
  assert.equal(normalizeCustomId(CustomIds.RenameButton), CustomIds.RenameButton);
  assert.equal(normalizeCustomId(CustomIds.RenameModal), CustomIds.RenameModal);
  assert.equal(normalizeCustomId("some-other-bot:button"), "some-other-bot:button");
});
