/**
 * Small pure utilities shared across UI, storage, and validation code.
 * Everything here is synchronous and side-effect free for easy unit testing.
 */

/**
 * Formats a ticket number for display, padding to four digits (`1` -> `0001`).
 * Numbers larger than four digits are left intact.
 */
export function formatTicketNumber(ticketNumber: number): string {
  return String(ticketNumber).padStart(4, "0");
}

/**
 * Checks whether a string looks like a Discord snowflake ID.
 * Discord IDs are currently 17-20 decimal digits; this rejects malformed input
 * before it reaches API calls or is persisted as a guild/user identifier.
 */
export function isSnowflake(value: string): boolean {
  return /^\d{17,20}$/.test(value);
}

/**
 * Converts arbitrary text into the ASCII slug format used for ticket channel
 * names. Returns an empty string when nothing usable remains.
 *
 * Normalization steps:
 * 1. NFKD-decompose and strip combining marks so accented letters become ASCII.
 * 2. Lowercase and collapse unsupported characters into single hyphens.
 * 3. Trim leading/trailing separators and enforce Discord's length budget.
 */
export function toChannelSlug(input: string, maxLength = 90): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/[-_]+$/g, "");
}

/**
 * Builds a readable, ASCII-only ticket channel name such as
 * `ticket-0007-jane_doe`. Falls back to the number-only prefix when the
 * username has no usable characters.
 */
export function buildTicketChannelName(ticketNumber: number, username: string): string {
  const prefix = `ticket-${formatTicketNumber(ticketNumber)}`;
  const suffix = toChannelSlug(username, 32);
  return suffix.length > 0 ? `${prefix}-${suffix}` : prefix;
}

/**
 * Builds a renamed ticket channel name while preserving the required
 * `ticket-<number>-<name>` format. Discord caps channel names at 100
 * characters, so the sanitized suffix is truncated to fit the prefix.
 * Returns null when the supplied name has no usable characters left.
 */
export function buildRenamedTicketChannelName(
  ticketNumber: number,
  rawName: string,
): string | null {
  const prefix = `ticket-${formatTicketNumber(ticketNumber)}`;
  const slug = toChannelSlug(rawName, 100);
  // If the user included the current ticket prefix in their input (for example
  // by editing the existing channel name), strip it so we do not duplicate it.
  const slugWithoutPrefix = slug.replace(
    new RegExp(`^ticket-0*${ticketNumber}(?:-|$)`),
    "",
  );
  const maxSuffixLength = Math.max(0, 100 - prefix.length - 1);
  const suffix = toChannelSlug(slugWithoutPrefix, maxSuffixLength);
  return suffix.length > 0 ? `${prefix}-${suffix}` : null;
}

/**
 * Shortens text to fit an embed field or other length-limited destination,
 * appending an ellipsis when truncation occurs. Handles maxLength <= 1 safely.
 */
export function truncateText(input: string, maxLength: number): string {
  if (input.length <= maxLength) return input;
  if (maxLength <= 1) return input.slice(0, maxLength);
  return `${input.slice(0, maxLength - 1)}…`;
}
