export function formatTicketNumber(ticketNumber: number): string {
  return String(ticketNumber).padStart(4, "0");
}

export function isSnowflake(value: string): boolean {
  return /^\d{17,20}$/.test(value);
}

/**
 * Converts arbitrary text into the ASCII slug format used for ticket channel
 * names. Returns an empty string when nothing usable remains.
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

export function buildTicketChannelName(ticketNumber: number, username: string): string {
  const prefix = `ticket-${formatTicketNumber(ticketNumber)}`;
  const suffix = toChannelSlug(username, 32);
  return suffix.length > 0 ? `${prefix}-${suffix}` : prefix;
}

export function truncateText(input: string, maxLength: number): string {
  if (input.length <= maxLength) return input;
  if (maxLength <= 1) return input.slice(0, maxLength);
  return `${input.slice(0, maxLength - 1)}…`;
}
