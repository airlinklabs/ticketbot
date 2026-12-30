/**
 * Radar security-alert ticket embed.
 *
 * Security alert tickets use a distinct warning layout: a red/severity-colored
 * card with radar metadata (severity, affected server, finding count, link)
 * extracted from the `scan.finding` payload.
 */
import { EmbedBuilder } from "discord.js";
import { Colors } from "../constants.js";
import type { Ticket } from "../types.js";
import { formatTicketNumber, truncateText } from "../utils.js";

/** Maps alert severity strings to Discord embed accent colors. */
function severityColor(severity: string | null | undefined): number {
  switch (severity?.trim().toLowerCase()) {
    case "critical":
      return Colors.Danger;
    case "high":
      return 0xe67e22;
    case "medium":
    case "moderate":
      return Colors.Warning;
    case "low":
      return Colors.Success;
    default:
      return Colors.Danger;
  }
}

/** Only http(s) links are rendered as clickable markdown in alerts. */
function safeHttpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Builds the dedicated embed for `type: "security"` tickets (created by radar
 * `scan.finding` webhooks or staff using `/ticket open type:Security Alert`).
 */
export function buildSecurityAlertEmbed(ticket: Ticket): EmbedBuilder {
  const metadata = ticket.metadata ?? {};
  const status =
    ticket.status === "closed"
      ? "Closed"
      : ticket.claimedBy
        ? "Open · Claimed"
        : "Open · Unclaimed";

  // Webhook alerts are automated and never mention the configured owner.
  const openedByValue =
    ticket.source === "webhook" ? "Opened automatically" : `<@${ticket.ownerId}>`;
  // Discord caps field values at 1024 characters; clamp alert metadata too.
  const fieldValue = (value: string | null | undefined): string =>
    truncateText(value ?? "Unknown", 1024);
  const fields = [
    { name: "Severity", value: fieldValue(metadata.severity), inline: true },
    { name: "Server", value: fieldValue(metadata.server), inline: true },
    { name: "Findings", value: fieldValue(metadata.findingCount), inline: true },
    { name: "Status", value: status, inline: true },
    {
      name: "Claimed by",
      value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : "Unclaimed",
      inline: true,
    },
    { name: "Opened by", value: openedByValue, inline: true },
  ];
  // Preserve the staff on-behalf indicator for manually opened security alerts.
  if (ticket.openedById && ticket.openedById !== ticket.ownerId) {
    fields.push({
      name: "Opened on behalf by",
      value: `<@${ticket.openedById}>`,
      inline: true,
    });
  }
  const radarUrl = safeHttpUrl(metadata.url);
  if (radarUrl) {
    fields.push({
      name: "Radar",
      value: truncateText(`[View finding in radar](${radarUrl})`, 1024),
      inline: false,
    });
  }

  // Prefer the clean alert body; manually created security tickets have no
  // metadata.body and fall back to the ticket's details text.
  const description =
    metadata.body ??
    (ticket.metadata ? "_No additional details were provided._" : ticket.details) ??
    "_No additional details were provided._";

  return new EmbedBuilder()
    .setColor(ticket.status === "closed" ? Colors.Neutral : severityColor(metadata.severity))
    .setTitle(
      `🚨 Security Alert #${formatTicketNumber(ticket.number)} — ${truncateText(ticket.subject, 200)}`,
    )
    .setDescription(truncateText(description || "_No additional details were provided._", 4096))
    .addFields(...fields)
    .setFooter({ text: `Security Alert • Ticket ID ${ticket.id}` })
    .setTimestamp(new Date(ticket.createdAt));
}
