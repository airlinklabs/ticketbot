/**
 * Unit tests for Discord UI builders and the `/ticket` command definition.
 * Builders return pure Discord.js structures, inspected via `.toJSON()`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPanelRow, buildTicketButtons } from "../src/buttons/index.js";
import { ticketCommand } from "../src/commands/tickets/index.js";
import { CustomIds, InputIds } from "../src/constants.js";
import {
  buildCloseLogEmbed,
  buildCloseResultEmbed,
  buildConfigEmbed,
  buildPanelEmbed,
  buildStatsEmbed,
  buildTicketEmbed,
  buildTicketOpenedEmbed,
} from "../src/embeds/index.js";
import { buildOpenModal, buildRenameModal } from "../src/modals/index.js";
import type { GuildConfig, Ticket } from "../src/types.js";

// Baseline open, unclaimed ticket used as a fixture for embed/button tests.
const openTicket: Ticket = {
  id: "guild-1-7",
  guildId: "guild-1",
  channelId: "channel-7",
  messageId: "message-7",
  ownerId: "owner-1",
  number: 7,
  subject: "Billing question",
  details: "",
  status: "open",
  claimedBy: null,
  createdAt: "2026-12-29T14:00:00.000Z",
  closedAt: null,
  closedBy: null,
  closeReason: null,
};

// Baseline guild configuration used by config embed tests.
const config: GuildConfig = {
  staffRoleId: "role-staff",
  categoryId: null,
  logChannelId: "channel-logs",
  maxOpenPerUser: 2,
};

// Command schema is the contract between deployer and interaction handlers.
test("/ticket command exposes all expected subcommands", () => {
  const json = ticketCommand.toJSON();
  assert.equal(json.name, "ticket");
  const subcommands = (json.options ?? []).map((option) => option.name);
  assert.deepEqual(subcommands, [
    "open",
    "panel",
    "config",
    "close",
    "claim",
    "add",
    "remove",
    "reassign",
    "rename",
    "stats",
  ]);
  const openCommand = (json.options ?? []).find((option) => option.name === "open");
  assert.deepEqual(
    (openCommand?.options ?? []).map((option) => option.name),
    ["user", "subject", "details", "type"],
  );
  const typeOption = (openCommand?.options ?? []).find((option) => option.name === "type");
  assert.deepEqual(
    typeOption?.choices?.map((choice) => choice.value),
    ["regular", "security"],
  );
  // `/ticket reassign` requires the member who should become the new owner.
  const reassignCommand = (json.options ?? []).find((option) => option.name === "reassign");
  assert.equal(reassignCommand?.options?.[0]?.name, "user");
  assert.equal(reassignCommand?.options?.[0]?.required, true);
  // `/ticket rename` works with no name option by opening the rename modal.
  const renameCommand = (json.options ?? []).find((option) => option.name === "rename");
  assert.equal(renameCommand?.options?.[0]?.name, "name");
  assert.equal(renameCommand?.options?.[0]?.required, false);
});

// Minimal JSON shapes used to inspect component builders without Discord runtime.
interface TestButton {
  custom_id?: string;
  label?: string;
  disabled?: boolean;
}

interface TestInput {
  custom_id?: string;
  required?: boolean;
}

/** Extracts button JSON from an ActionRowBuilder for assertions. */
function inspectRow(row: { toJSON(): unknown } | undefined): TestButton[] {
  return (row?.toJSON() as { components?: TestButton[] } | undefined)?.components ?? [];
}

// Stable custom IDs are required so existing panels keep working after restarts.
test("panel components and open modal use stable custom IDs", () => {
  const panelButtons = inspectRow(buildPanelRow());
  assert.equal(panelButtons[0]?.custom_id, CustomIds.OpenButton);
  assert.equal(panelButtons[0]?.label, "Open Ticket");

  const modal = buildOpenModal().toJSON() as unknown as {
    custom_id?: string;
    components?: { components?: TestInput[] }[];
  };
  const subjectInput = modal.components?.[0]?.components?.[0];
  const detailsInput = modal.components?.[1]?.components?.[0];
  assert.equal(modal.custom_id, CustomIds.OpenModal);
  assert.equal(subjectInput?.custom_id, InputIds.Subject);
  assert.equal(subjectInput?.required, true);
  assert.equal(detailsInput?.custom_id, InputIds.Details);
  assert.equal(detailsInput?.required, false);

  // Rename modal has a required channel-name input matching the rename handler.
  const renameModal = buildRenameModal(openTicket).toJSON() as unknown as {
    custom_id?: string;
    components?: { components?: TestInput[] }[];
  };
  const nameInput = renameModal.components?.[0]?.components?.[0];
  assert.equal(renameModal.custom_id, CustomIds.RenameModal);
  assert.equal(nameInput?.custom_id, InputIds.Rename);
  assert.equal(nameInput?.required, true);
});

// Panel embed falls back to defaults and trims custom text options.
test("panel embed uses defaults and accepts custom text", () => {
  const defaultEmbed = buildPanelEmbed().toJSON();
  assert.equal(defaultEmbed.title, "Support Tickets");
  assert.match(defaultEmbed.description ?? "", /Open Ticket/);

  const custom = buildPanelEmbed("  Help Desk  ", "  Custom description  ").toJSON();
  assert.equal(custom.title, "Help Desk");
  assert.equal(custom.description, "Custom description");
});

// Claim button toggles label; both buttons disable once the ticket is closed.
test("ticket buttons reflect claimed and closed states", () => {
  const unclaimed = inspectRow(buildTicketButtons(openTicket)[0]);
  assert.equal(unclaimed[0]?.custom_id, CustomIds.ClaimButton);
  assert.equal(unclaimed[0]?.label, "Claim");
  assert.equal(unclaimed[1]?.custom_id, CustomIds.CloseButton);
  assert.equal(unclaimed[1]?.disabled, false);
  assert.equal(unclaimed[2]?.custom_id, CustomIds.RenameButton);
  assert.equal(unclaimed[2]?.label, "Rename Ticket");
  assert.equal(unclaimed[2]?.disabled, false);

  const claimed = inspectRow(buildTicketButtons({ ...openTicket, claimedBy: "staff-1" })[0]);
  assert.equal(claimed[0]?.label, "Unclaim");

  const closed = inspectRow(buildTicketButtons({ ...openTicket, status: "closed" })[0]);
  assert.equal(closed[0]?.disabled, true);
  assert.equal(closed[1]?.disabled, true);
  assert.equal(closed[2]?.disabled, true);
});

// Verify state-dependent fields across ticket, on-behalf, webhook, config, and stats embeds.
test("ticket, config, and stats embeds render current state", () => {
  const ticketEmbed = buildTicketEmbed(openTicket).toJSON();
  assert.equal(ticketEmbed.title, "Ticket #0007 — Billing question");
  assert.equal(ticketEmbed.description, "_No additional details were provided._");
  const claimedField = ticketEmbed.fields?.find((field) => field.name === "Claimed by");
  assert.equal(claimedField?.value, "Unclaimed");

  const claimedEmbed = buildTicketEmbed({
    ...openTicket,
    claimedBy: "staff-1",
    details: "Details here",
  }).toJSON();
  assert.equal(claimedEmbed.description, "Details here");
  assert.equal(claimedEmbed.fields?.find((field) => field.name === "Claimed by")?.value, "<@staff-1>");
  assert.equal(claimedEmbed.color, 0xfee75c);

  // Webhook-created tickets are shown as automated and never mention the owner.
  const webhookEmbed = buildTicketEmbed({ ...openTicket, source: "webhook" }).toJSON();
  assert.equal(
    webhookEmbed.fields?.find((field) => field.name === "Opened by")?.value,
    "Opened automatically",
  );
  assert.doesNotMatch(JSON.stringify(webhookEmbed), /<@owner-1>/);

  const onBehalfEmbed = buildTicketEmbed({
    ...openTicket,
    ownerId: "owner-1",
    openedById: "staff-1",
  }).toJSON();
  assert.equal(
    onBehalfEmbed.fields?.find((field) => field.name === "Opened on behalf by")?.value,
    "<@staff-1>",
  );

  const openedForOther = buildTicketOpenedEmbed(
    { ...openTicket, ownerId: "owner-1", openedById: "staff-1" },
    "staff-1",
  ).toJSON();
  assert.match(openedForOther.description ?? "", /for <@owner-1> is ready/);

  const configEmbed = buildConfigEmbed(config, false).toJSON();
  assert.equal(configEmbed.title, "Ticket System Configured");
  assert.equal(
    configEmbed.fields?.find((field) => field.name === "Ticket category")?.value,
    "Not set (server root)",
  );

  const statsEmbed = buildStatsEmbed({
    open: 3,
    claimed: 1,
    unclaimed: 2,
    closed: 4,
    total: 7,
  }).toJSON();
  assert.equal(statsEmbed.fields?.find((field) => field.name === "Total tickets")?.value, "7");
});

// Each ticket type renders a distinct embed layout.
test("security ticket type uses the dedicated security alert embed", () => {
  const alertEmbed = buildTicketEmbed({
    ...openTicket,
    type: "security",
    source: "webhook",
    subject: "Suspicious files on Test-evoker",
    details: "**Severity:** critical\n\nBody text",
    metadata: {
      severity: "critical",
      server: "Test-evoker",
      findingCount: "1",
      url: "https://free.hyper-krank.eu/admin/radar",
      body: "Body text",
    },
  }).toJSON();

  assert.match(alertEmbed.title ?? "", /^🚨 Security Alert #0007 — Suspicious files/);
  assert.equal(alertEmbed.description, "Body text");
  assert.equal(alertEmbed.color, 0xed4245);
  assert.equal(alertEmbed.fields?.find((field) => field.name === "Severity")?.value, "critical");
  assert.equal(alertEmbed.fields?.find((field) => field.name === "Server")?.value, "Test-evoker");
  assert.equal(alertEmbed.fields?.find((field) => field.name === "Findings")?.value, "1");
  assert.equal(
    alertEmbed.fields?.find((field) => field.name === "Opened by")?.value,
    "Opened automatically",
  );
  assert.match(
    alertEmbed.fields?.find((field) => field.name === "Radar")?.value ?? "",
    /View finding in radar/,
  );
  assert.doesNotMatch(JSON.stringify(alertEmbed), /<@owner-1>/);
  assert.match(alertEmbed.footer?.text ?? "", /^Security Alert/);
});

// The close result embed must accurately report transcript/log/channel outcomes.
test("close result embed explains transcript, log, and channel outcomes", () => {
  const result = buildCloseResultEmbed({
    ticket: { ...openTicket, status: "closed", closedBy: "staff-1", closedAt: "2026-12-29T15:05:00.000Z" },
    transcriptFileName: "transcript-0007.html",
    transcriptFilePath: "/tmp/transcript-0007.html",
    messageCount: 12,
    logDelivered: true,
    logChannelId: "channel-logs",
    channelExisted: true,
    deletionScheduled: true,
  }).toJSON();

  assert.equal(result.title, "Ticket #0007 Closed");
  assert.equal(
    result.fields?.find((field) => field.name === "Log channel")?.value,
    "Posted to <#channel-logs>",
  );
  assert.equal(
    result.fields?.find((field) => field.name === "Ticket channel")?.value,
    "Deleting in a few seconds",
  );

  const failed = buildCloseResultEmbed({
    ticket: { ...openTicket, status: "closed", closedBy: "staff-1" },
    transcriptFileName: "transcript-0007.html",
    transcriptFilePath: null,
    messageCount: 3,
    logDelivered: false,
    logChannelId: null,
    channelExisted: true,
    deletionScheduled: false,
  }).toJSON();

  assert.match(
    failed.fields?.find((field) => field.name === "Log channel")?.value ?? "",
    /No log channel configured/,
  );
  assert.match(
    failed.fields?.find((field) => field.name === "Ticket channel")?.value ?? "",
    /missing Manage Channels permission/,
  );
});

// The log-channel embed includes closer, claimer, reason, and transcript filename.
test("close log embed includes ticket context and transcript name", () => {
  const closedTicket: Ticket = {
    ...openTicket,
    status: "closed",
    claimedBy: "staff-2",
    closedBy: "staff-1",
    closedAt: "2026-12-29T15:05:00.000Z",
    closeReason: "Solved",
  };
  // The embed only reads id, username, and mention formatting from the closer.
  const closedBy = {
    id: "staff-1",
    user: { username: "bob" },
    toString: () => "<@staff-1>",
  } as unknown as Parameters<typeof buildCloseLogEmbed>[1];

  const embed = buildCloseLogEmbed(closedTicket, closedBy, {
    messageCount: 5,
    transcriptFileName: "transcript-0007.html",
  }).toJSON();

  assert.equal(embed.title, "Ticket Closed");
  assert.equal(embed.fields?.find((field) => field.name === "Closed by")?.value, "<@staff-1> (bob)");
  assert.equal(embed.fields?.find((field) => field.name === "Claimed by")?.value, "<@staff-2>");
  assert.equal(embed.fields?.find((field) => field.name === "Reason")?.value, "Solved");
  assert.equal(
    embed.fields?.find((field) => field.name === "Transcript")?.value,
    "`transcript-0007.html`",
  );
});
