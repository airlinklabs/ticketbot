/**
 * Shared identifiers, colors, limits, and timing constants.
 *
 * Keeping these values in one module prevents interaction handlers and UI
 * builders from drifting apart on custom IDs or validation limits.
 */

/**
 * Custom IDs attached to buttons and modals. Discord routes interactions back
 * to handlers by these strings, so they must remain stable across restarts.
 */
export const CustomIds = {
  OpenButton: "ticket-button:open",
  OpenModal: "ticket-modal:open-modal",
  ClaimButton: "ticket-button:claim",
  CloseButton: "ticket-button:close",
  CloseModal: "ticket-modal:close-modal",
  RenameModal: "ticket-modal:rename-modal",
  RenameButton: "ticket-button:rename",
} as const;

/**
 * Custom IDs used by panels, ticket control messages, and modals posted before
 * the `ticket-button:`/`ticket-modal:` naming convention existed. These stay
 * registered so old Discord messages keep working until they are refreshed.
 */
export const LegacyCustomIds = {
  OpenButton: "ticket:open",
  OpenModal: "ticket:open-modal",
  ClaimButton: "ticket:claim",
  CloseButton: "ticket:close",
  CloseModal: "ticket:close-modal",
} as const;

/**
 * Maps legacy component custom IDs onto their current equivalents so all
 * interaction handlers can share a single switch statement.
 */
export function normalizeCustomId(customId: string): string {
  switch (customId) {
    case LegacyCustomIds.OpenButton:
      return CustomIds.OpenButton;
    case LegacyCustomIds.OpenModal:
      return CustomIds.OpenModal;
    case LegacyCustomIds.ClaimButton:
      return CustomIds.ClaimButton;
    case LegacyCustomIds.CloseButton:
      return CustomIds.CloseButton;
    case LegacyCustomIds.CloseModal:
      return CustomIds.CloseModal;
    default:
      return customId;
  }
}

/** Text input IDs used inside the open and close modals. */
export const InputIds = {
  Subject: "subject",
  Details: "details",
  CloseReason: "reason",
  Rename: "rename",
} as const;

/** Embed accent colors chosen from Discord's standard visual palette. */
export const Colors = {
  Brand: 0x5865f2,
  Success: 0x57f287,
  Warning: 0xfee75c,
  Danger: 0xed4245,
  Neutral: 0x99aab5,
} as const;

/**
 * User-facing length limits. Discord imposes its own component limits, but
 * enforcing smaller bounds here keeps embeds readable and storage predictable.
 */
export const Limits = {
  Subject: 100,
  Details: 1000,
  CloseReason: 500,
  TranscriptMessages: 5000,
} as const;

/** Delay before deleting a closed ticket channel so users can see the notice. */
export const CLOSE_DELETE_DELAY_MS = 5000;

/** HTTP route path exposed by the built-in webhook receiver. */
export const WEBHOOK_PATH = "/webhooks/tickets";

/** Default listener port when WEBHOOK_PORT is not configured. */
export const DEFAULT_WEBHOOK_PORT = 3001;
