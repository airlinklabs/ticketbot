/**
 * Discord embed, button, and modal builders.
 *
 * UI construction is kept pure: every builder takes domain objects/strings and
 * returns Discord.js components without touching the API. That makes embeds
 * easy to unit test (via `.toJSON()`) and keeps interaction handlers focused on
 * flow control rather than formatting.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type GuildMember,
} from "discord.js";
import { Colors, CustomIds, InputIds, Limits } from "./constants.js";
import type {
  CloseTicketResult,
  GuildConfig,
  Ticket,
  TicketStats,
} from "./types.js";
import { formatTicketNumber, truncateText } from "./utils.js";

// Defaults used when /ticket panel is posted without custom text.
const DEFAULT_PANEL_TITLE = "Support Tickets";
const DEFAULT_PANEL_DESCRIPTION =
  "Need help? Click **Open Ticket** below and tell us what you need.\n\nA private channel will be created where you can talk with our support team.";

/** Builds the public panel embed shown in the configured ticket channel. */
export function buildPanelEmbed(
  title?: string | null,
  description?: string | null,
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Brand)
    .setTitle(title?.trim() || DEFAULT_PANEL_TITLE)
    .setDescription(description?.trim() || DEFAULT_PANEL_DESCRIPTION);
}

/** Builds the one-button action row attached to the ticket panel. */
export function buildPanelRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      // Stable custom ID lets interactions.ts route clicks to the open modal.
      .setCustomId(CustomIds.OpenButton)
      .setLabel("Open Ticket")
      .setStyle(ButtonStyle.Primary)
      .setEmoji("🎫"),
  );
}

/** Builds the modal shown when a member clicks "Open Ticket". */
export function buildOpenModal(): ModalBuilder {
  // Subject is required and capped by Limits.Subject.
  const subjectInput = new TextInputBuilder()
    .setCustomId(InputIds.Subject)
    .setLabel("Subject")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("Briefly describe your issue")
    .setMinLength(1)
    .setMaxLength(Limits.Subject)
    .setRequired(true);

  // Details are optional; paragraph style gives the user a larger text box.
  const detailsInput = new TextInputBuilder()
    .setCustomId(InputIds.Details)
    .setLabel("Details (optional)")
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder("Share any details that will help us assist you")
    .setMaxLength(Limits.Details)
    .setRequired(false);

  return new ModalBuilder()
    .setCustomId(CustomIds.OpenModal)
    .setTitle("Open a Support Ticket")
    .addComponents(
      // Each text input must sit in its own action row.
      new ActionRowBuilder<TextInputBuilder>().addComponents(subjectInput),
      new ActionRowBuilder<TextInputBuilder>().addComponents(detailsInput),
    );
}

/** Builds the close confirmation modal, including the ticket number in its title. */
export function buildCloseModal(ticket: Ticket): ModalBuilder {
  const reasonInput = new TextInputBuilder()
    .setCustomId(InputIds.CloseReason)
    .setLabel("Reason for closing (optional)")
    .setStyle(TextInputStyle.Paragraph)
    .setPlaceholder("Let the ticket owner know why this ticket is being closed")
    .setMaxLength(Limits.CloseReason)
    .setRequired(false);

  return new ModalBuilder()
    .setCustomId(CustomIds.CloseModal)
    .setTitle(`Close Ticket #${formatTicketNumber(ticket.number)}`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput));
}

/**
 * Builds the rename modal used by both the ticket Rename button and
 * `/ticket rename` when no name option is provided. The submitted value is
 * passed to TicketService.renameTicket, which sanitizes it into a channel slug.
 */
export function buildRenameModal(ticket: Ticket): ModalBuilder {
  const nameInput = new TextInputBuilder()
    .setCustomId(InputIds.Rename)
    .setLabel("New channel name")
    .setStyle(TextInputStyle.Short)
    .setPlaceholder("e.g. billing-issue")
    .setMinLength(1)
    // Discord channel names are capped at 100 characters; the service further
    // truncates sanitized slugs to 90.
    .setMaxLength(90)
    .setRequired(true);

  return new ModalBuilder()
    .setCustomId(CustomIds.RenameModal)
    .setTitle(`Rename Ticket #${formatTicketNumber(ticket.number)}`)
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(nameInput));
}

/**
 * Builds the main ticket status embed shown on the intro/control message.
 * Status text and accent color reflect open/claimed/closed state.
 * For webhook-created tickets the owner is shown as "Opened automatically" to
 * avoid pinging or exposing a specific member as the opener.
 */
export function buildTicketEmbed(ticket: Ticket): EmbedBuilder {
  const status =
    ticket.status === "closed"
      ? "Closed"
      : ticket.claimedBy
        ? "Open · Claimed"
        : "Open · Unclaimed";

  // Webhook tickets are automated; Discord tickets mention their owner.
  const openedByValue =
    ticket.source === "webhook" ? "Opened automatically" : `<@${ticket.ownerId}>`;
  const fields = [
    { name: "Opened by", value: openedByValue, inline: true },
    {
      name: "Claimed by",
      value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : "Unclaimed",
      inline: true,
    },
    { name: "Status", value: status, inline: true },
  ];
  // Only add the on-behalf field when a staff member opened it for someone else.
  if (ticket.openedById && ticket.openedById !== ticket.ownerId) {
    fields.push({
      name: "Opened on behalf by",
      value: `<@${ticket.openedById}>`,
      inline: true,
    });
  }

  return new EmbedBuilder()
    .setColor(
      ticket.status === "closed"
        ? Colors.Neutral
        : ticket.claimedBy
          ? Colors.Warning
          : Colors.Brand,
    )
    .setTitle(
      `Ticket #${formatTicketNumber(ticket.number)} — ${truncateText(ticket.subject, 200)}`,
    )
    .setDescription(ticket.details || "_No additional details were provided._")
    .addFields(...fields)
    .setFooter({ text: `Ticket ID ${ticket.id}` })
    .setTimestamp(new Date(ticket.createdAt));
}

/**
 * Builds Claim/Close/Rename buttons for a ticket. Buttons are disabled once
 * the ticket is closed and the Claim button toggles label/style for claimed state.
 */
export function buildTicketButtons(ticket: Ticket): ActionRowBuilder<ButtonBuilder>[] {
  const closed = ticket.status === "closed";
  const claimed = ticket.claimedBy !== null;

  return [
    new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(CustomIds.ClaimButton)
        .setLabel(claimed ? "Unclaim" : "Claim")
        .setStyle(claimed ? ButtonStyle.Secondary : ButtonStyle.Success)
        .setEmoji(claimed ? "↩️" : "🙋")
        .setDisabled(closed),
      new ButtonBuilder()
        .setCustomId(CustomIds.CloseButton)
        .setLabel("Close Ticket")
        .setStyle(ButtonStyle.Danger)
        .setEmoji("🔒")
        .setDisabled(closed),
      new ButtonBuilder()
        .setCustomId(CustomIds.RenameButton)
        .setLabel("Rename Ticket")
        .setStyle(ButtonStyle.Secondary)
        .setEmoji("✏️")
        .setDisabled(closed),
    ),
  ];
}

/**
 * Builds the ephemeral confirmation shown to whoever opened a ticket.
 * When opened on behalf of another member, the wording links to that owner
 * and explains how staff can claim it; otherwise it addresses the owner.
 */
export function buildTicketOpenedEmbed(ticket: Ticket, forUserId?: string): EmbedBuilder {
  const description =
    forUserId && forUserId !== ticket.ownerId
      ? `Ticket #${formatTicketNumber(ticket.number)} for <@${ticket.ownerId}> is ready: <#${ticket.channelId}>\n\nUse \`/ticket claim\` inside the channel to take it.`
      : `Your private ticket channel is ready: <#${ticket.channelId}>\n\nOur support team has been notified. Use \`/ticket close\` inside the channel whenever you're done.`;
  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setTitle("Ticket Opened")
    .setDescription(description);
}

/** Confirms where the persistent ticket panel was posted. */
export function buildPanelPostedEmbed(channelId: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setDescription(`The ticket panel has been posted in <#${channelId}>.`);
}

/** Ephemeral error embed shown for validation failures and unexpected errors. */
export function buildErrorEmbed(message: string): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Danger)
    .setTitle("Unable to Complete That")
    .setDescription(message);
}

/** Summarizes the saved configuration after `/ticket config`. */
export function buildConfigEmbed(config: GuildConfig, updated: boolean): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setTitle(updated ? "Ticket System Updated" : "Ticket System Configured")
    .addFields(
      { name: "Staff role", value: `<@&${config.staffRoleId}>`, inline: true },
      {
        name: "Ticket category",
        value: config.categoryId ? `<#${config.categoryId}>` : "Not set (server root)",
        inline: true,
      },
      {
        name: "Log channel",
        value: config.logChannelId ? `<#${config.logChannelId}>` : "Not set",
        inline: true,
      },
      {
        name: "Max open tickets per user",
        value: String(config.maxOpenPerUser),
        inline: true,
      },
    )
    .setFooter({ text: "Post the panel with /ticket panel" });
}

/** Displays aggregate ticket counts returned by `TicketStore.getStats`. */
export function buildStatsEmbed(stats: TicketStats): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Brand)
    .setTitle("Ticket Statistics")
    .addFields(
      { name: "Open tickets", value: String(stats.open), inline: true },
      { name: "Claimed", value: String(stats.claimed), inline: true },
      { name: "Unclaimed", value: String(stats.unclaimed), inline: true },
      { name: "Closed tickets", value: String(stats.closed), inline: true },
      { name: "Total tickets", value: String(stats.total), inline: true },
    );
}

/**
 * Builds the notice posted inside the ticket channel before it is deleted.
 * The closing text explains whether the channel will be removed or left behind
 * when the bot lacks Manage Channels permission.
 */
export function buildCloseNoticeEmbed(
  ticket: Ticket,
  closedById: string,
  reason: string | null,
  willDelete: boolean,
): EmbedBuilder {
  const lines = [`This ticket has been closed by <@${closedById}>.`];
  if (reason) lines.push(`**Reason:** ${truncateText(reason, 500)}`);
  lines.push(
    willDelete
      ? "\nA transcript has been saved. This channel will be deleted in a few seconds."
      : "\nA transcript has been saved. I don't have permission to delete this channel, so it has been left in place.",
  );

  return new EmbedBuilder()
    .setColor(Colors.Neutral)
    .setTitle(`Ticket #${formatTicketNumber(ticket.number)} Closed`)
    .setDescription(lines.join("\n"))
    .setFooter({ text: `Ticket ID ${ticket.id}` });
}

/**
 * Builds the log embed posted to the configured log channel when a ticket
 * closes. Includes ticket metadata, closer details, message count, and the
 * transcript filename for server-side record keeping.
 */
export function buildCloseLogEmbed(
  ticket: Ticket,
  closedBy: GuildMember,
  info: { messageCount: number; transcriptFileName: string | null },
): EmbedBuilder {
  return new EmbedBuilder()
    .setColor(Colors.Danger)
    .setTitle("Ticket Closed")
    .addFields(
      {
        name: "Ticket",
        value: `#${formatTicketNumber(ticket.number)} — ${truncateText(ticket.subject, 200)}`,
        inline: false,
      },
      {
        name: "Opened by",
        // Match the ticket embed: webhook-created tickets are automated.
        value: ticket.source === "webhook" ? "Opened automatically" : `<@${ticket.ownerId}>`,
        inline: true,
      },
      {
        name: "Claimed by",
        value: ticket.claimedBy ? `<@${ticket.claimedBy}>` : "Unclaimed",
        inline: true,
      },
      {
        name: "Closed by",
        value: `<@${closedBy.id}> (${closedBy.user.username})`,
        inline: true,
      },
      {
        name: "Reason",
        value: ticket.closeReason ? truncateText(ticket.closeReason, 1000) : "No reason provided",
        inline: false,
      },
      { name: "Messages", value: String(info.messageCount), inline: true },
      {
        name: "Transcript",
        value: info.transcriptFileName
          ? `\`${info.transcriptFileName}\``
          : "Unavailable",
        inline: true,
      },
    )
    .setFooter({ text: `Ticket ID ${ticket.id}` })
    .setTimestamp(new Date(ticket.closedAt ?? Date.now()));
}

/**
 * Builds the ephemeral summary shown in the channel after closing, explaining
 * exactly what happened to the transcript, log post, and channel deletion so
 * staff can tell whether a permission/config issue prevented delivery.
 */
export function buildCloseResultEmbed(result: CloseTicketResult): EmbedBuilder {
  const { ticket } = result;
  const hasTranscript = result.transcriptFileName !== null;

  // Transcript status: filename, or a note that the channel was already gone.
  let transcriptValue = hasTranscript
    ? `\`${result.transcriptFileName}\``
    : "Unavailable — the ticket channel no longer existed.";
  if (hasTranscript && result.transcriptFilePath) {
    transcriptValue += "\nSaved on the bot host as a backup.";
  }

  // Log delivery outcome: posted, failed, or no log channel configured.
  let logValue: string;
  if (result.logDelivered && result.logChannelId) {
    logValue = `Posted to <#${result.logChannelId}>`;
  } else if (result.logChannelId) {
    logValue = `Could not post to <#${result.logChannelId}>. Transcript kept locally.`;
  } else {
    logValue = "No log channel configured. Transcript kept locally.";
  }

  // Channel cleanup outcome: already gone, scheduled deletion, or left in place.
  let channelValue: string;
  if (!result.channelExisted) {
    channelValue = "Channel was already gone";
  } else if (result.deletionScheduled) {
    channelValue = "Deleting in a few seconds";
  } else {
    channelValue = "Left in place (missing Manage Channels permission)";
  }

  return new EmbedBuilder()
    .setColor(Colors.Success)
    .setTitle(`Ticket #${formatTicketNumber(ticket.number)} Closed`)
    .setDescription(
      hasTranscript
        ? "The ticket has been closed and its history has been saved."
        : "The ticket has been closed. No transcript was created because its channel was already gone.",
    )
    .addFields(
      { name: "Transcript", value: transcriptValue, inline: false },
      { name: "Log channel", value: logValue, inline: false },
      { name: "Ticket channel", value: channelValue, inline: false },
      { name: "Messages captured", value: String(result.messageCount), inline: true },
      {
        name: "Closed by",
        value: ticket.closedBy ? `<@${ticket.closedBy}>` : "Unknown",
        inline: true,
      },
    )
    .setTimestamp(new Date(ticket.closedAt ?? Date.now()));
}
