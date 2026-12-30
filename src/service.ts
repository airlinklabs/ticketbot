import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AttachmentBuilder,
  CategoryChannel,
  ChannelType,
  DiscordAPIError,
  PermissionFlagsBits,
  TextChannel,
  type Guild,
  type GuildChannelCreateOptions,
  type GuildMember,
  type Message,
  type OverwriteResolvable,
} from "discord.js";
import { fetchSendableChannel } from "./channels.js";
import { CLOSE_DELETE_DELAY_MS, Limits } from "./constants.js";
import { UserError } from "./errors.js";
import { isStaff } from "./permissions.js";
import type { TicketStore } from "./store.js";
import {
  buildTranscriptFileName,
  fetchTranscriptMessages,
  messageToTranscriptEntry,
  renderTranscriptHtml,
} from "./transcript.js";
import type { CloseTicketResult, GuildConfig, OpenTicketOptions, Ticket } from "./types.js";
import {
  buildCloseLogEmbed,
  buildCloseNoticeEmbed,
  buildTicketButtons,
  buildTicketEmbed,
} from "./ui.js";
import { buildTicketChannelName, formatTicketNumber, toChannelSlug } from "./utils.js";

function isUnknownChannelError(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.code === 10003;
}

export class TicketService {
  private readonly pendingOpens = new Set<string>();
  private readonly closingTickets = new Set<string>();

  constructor(
    private readonly store: TicketStore,
    private readonly transcriptsDir: string,
    private readonly closeDelayMs: number = CLOSE_DELETE_DELAY_MS,
  ) {}

  async requireConfig(guildId: string): Promise<GuildConfig> {
    const config = await this.store.getGuildConfig(guildId);
    if (!config) {
      throw new UserError(
        "The ticket system has not been configured yet. An administrator can set it up with `/ticket config`.",
      );
    }
    return config;
  }

  async openTicket(
    guild: Guild,
    member: GuildMember,
    rawSubject: string,
    rawDetails: string,
    options: OpenTicketOptions = {},
  ): Promise<Ticket> {
    const config = await this.requireConfig(guild.id);
    const subject = rawSubject.trim();
    const details = rawDetails.trim();

    if (subject.length === 0) {
      throw new UserError("Please enter a subject for your ticket.");
    }
    if (subject.length > Limits.Subject) {
      throw new UserError(`The subject must be ${Limits.Subject} characters or fewer.`);
    }
    if (details.length > Limits.Details) {
      throw new UserError(`The details must be ${Limits.Details} characters or fewer.`);
    }

    if (options.externalId) {
      const existing = await this.store.getTicketByExternalId(guild.id, options.externalId);
      if (existing) return existing;
    }

    const enforceUserLimit = options.enforceUserLimit ?? true;
    const source = options.source ?? "discord";
    const automated = source === "webhook";
    const openedById = options.openedById ?? member.id;
    const openedForSomeoneElse = openedById !== member.id;
    const pendingKey = `${guild.id}:${member.id}`;
    if (this.pendingOpens.has(pendingKey)) {
      throw new UserError(
        openedForSomeoneElse
          ? `<@${member.id}> already has a ticket request in progress. Please wait a moment.`
          : "You already have a ticket request in progress. Please wait a moment.",
      );
    }
    this.pendingOpens.add(pendingKey);

    try {
      await this.reconcileUserTickets(guild, member.id);

      const activeTickets = await this.store.getActiveTicketsForUser(guild.id, member.id);
      if (enforceUserLimit && activeTickets.length >= config.maxOpenPerUser) {
        const links = activeTickets.map((ticket) => `<#${ticket.channelId}>`).join(", ");
        const noun = activeTickets.length === 1 ? "an open ticket" : `${activeTickets.length} open tickets`;
        if (openedForSomeoneElse) {
          throw new UserError(
            `<@${member.id}> already has ${noun}: ${links}. Close ${activeTickets.length === 1 ? "it" : "one"} before opening another.`,
          );
        }
        throw new UserError(
          `You already have ${noun}: ${links}. Close ${activeTickets.length === 1 ? "it" : "one"} before opening another.`,
        );
      }

      const staffRole =
        guild.roles.cache.get(config.staffRoleId) ??
        (await guild.roles.fetch(config.staffRoleId).catch(() => null));
      if (!staffRole) {
        throw new UserError(
          "The configured staff role no longer exists. Please ask an administrator to run `/ticket config` again.",
        );
      }

      const clientUser = guild.client.user;
      if (!clientUser) {
        throw new Error("The bot user is not available yet.");
      }

      let category: CategoryChannel | null = null;
      if (config.categoryId) {
        const fetchedCategory = await guild.channels.fetch(config.categoryId).catch(() => null);
        if (fetchedCategory instanceof CategoryChannel) {
          category = fetchedCategory;
        } else {
          console.warn(
            `[ticket] Category ${config.categoryId} in guild ${guild.id} was not found; creating the ticket at the server root.`,
          );
        }
      }

      const ticketNumber = await this.store.allocateTicketNumber(guild.id);
      const ticketNumberLabel = formatTicketNumber(ticketNumber);
      const overwrites: OverwriteResolvable[] = [
        {
          id: guild.roles.everyone.id,
          deny: [PermissionFlagsBits.ViewChannel],
        },
        {
          id: clientUser.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.ManageChannels,
            PermissionFlagsBits.ManageMessages,
          ],
        },
        {
          id: member.id,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.AddReactions,
          ],
        },
        {
          id: config.staffRoleId,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.AddReactions,
            PermissionFlagsBits.ManageMessages,
          ],
        },
      ];

      if (openedForSomeoneElse && openedById !== clientUser.id) {
        overwrites.push({
          id: openedById,
          allow: [
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory,
            PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.AttachFiles,
            PermissionFlagsBits.AddReactions,
            PermissionFlagsBits.ManageMessages,
          ],
        });
      }

      const createOptions: GuildChannelCreateOptions = {
        name: buildTicketChannelName(ticketNumber, member.user.username),
        type: ChannelType.GuildText,
        permissionOverwrites: overwrites,
        topic: automated
          ? `Ticket #${ticketNumberLabel} for ${member.user.tag} (${member.id}), opened automatically`
          : openedForSomeoneElse
            ? `Ticket #${ticketNumberLabel} for ${member.user.tag} (${member.id}), opened on behalf by ${openedById}`
            : `Ticket #${ticketNumberLabel} for ${member.user.tag} (${member.id})`,
        reason: automated
          ? `Ticket #${ticketNumberLabel} opened automatically for ${member.user.tag}`
          : openedForSomeoneElse
            ? `Ticket #${ticketNumberLabel} opened on behalf of ${member.user.tag} by ${openedById}`
            : `Ticket #${ticketNumberLabel} opened by ${member.user.tag}`,
      };
      if (category) {
        createOptions.parent = category;
      }

      const channel = await guild.channels.create(createOptions);
      const ticket: Ticket = {
        id: `${guild.id}-${ticketNumber}`,
        guildId: guild.id,
        channelId: channel.id,
        messageId: null,
        ownerId: member.id,
        openedById,
        number: ticketNumber,
        subject,
        details,
        status: "open",
        claimedBy: null,
        createdAt: new Date().toISOString(),
        closedAt: null,
        closedBy: null,
        closeReason: null,
        source,
        externalId: options.externalId ?? null,
      };

      await this.store.addTicket(ticket);

      try {
        const introMessage = await channel.send({
          content: automated ? `<@&${config.staffRoleId}>` : `${member} <@&${config.staffRoleId}>`,
          embeds: [buildTicketEmbed(ticket)],
          components: buildTicketButtons(ticket),
          allowedMentions: automated
            ? { parse: [], roles: [config.staffRoleId] }
            : { users: [member.id], roles: [config.staffRoleId] },
        });
        ticket.messageId = introMessage.id;
        await this.store.saveTicket(ticket);
      } catch (error) {
        await this.store.removeTicket(ticket.id).catch((removeError: unknown) => {
          console.error("[ticket] Failed to roll back ticket record after a send failure:", removeError);
        });
        await channel.delete("Rolling back failed ticket creation").catch((deleteError: unknown) => {
          console.error("[ticket] Failed to delete a ticket channel during rollback:", deleteError);
        });
        throw error;
      }

      return ticket;
    } finally {
      this.pendingOpens.delete(pendingKey);
    }
  }

  async getTicketByExternalId(guildId: string, externalId: string): Promise<Ticket | undefined> {
    return this.store.getTicketByExternalId(guildId, externalId);
  }

  async claimTicket(
    guild: Guild,
    channelId: string,
    actor: GuildMember,
  ): Promise<{ ticket: Ticket; unclaiming: boolean }> {
    const ticket = await this.requireActiveTicket(guild.id, channelId);
    const config = await this.requireConfig(guild.id);

    if (!isStaff(actor, config)) {
      throw new UserError("Only support staff can claim tickets.");
    }
    if (ticket.claimedBy !== null && ticket.claimedBy !== actor.id) {
      throw new UserError(`This ticket is already claimed by <@${ticket.claimedBy}>.`);
    }

    const previousClaim = ticket.claimedBy;
    const unclaiming = previousClaim === actor.id;
    ticket.claimedBy = unclaiming ? null : actor.id;

    try {
      await this.store.saveTicket(ticket);
    } catch (error) {
      ticket.claimedBy = previousClaim;
      throw error;
    }

    return { ticket, unclaiming };
  }

  /**
   * Re-renders the bot's control message after a state change made outside that
   * message (for example, `/ticket claim` instead of the Claim button).
   */
  async refreshTicketMessage(guild: Guild, ticket: Ticket): Promise<void> {
    if (!ticket.messageId) return;

    try {
      const channel = await guild.channels.fetch(ticket.channelId);
      if (!(channel instanceof TextChannel) || guild.client.user === null) return;

      const message = await channel.messages.fetch(ticket.messageId);
      if (message.author.id !== guild.client.user.id) return;

      await message.edit({
        embeds: [buildTicketEmbed(ticket)],
        components: buildTicketButtons(ticket),
        allowedMentions: { parse: [] },
      });
    } catch (error) {
      console.warn(`[ticket] Could not refresh the control message for ${ticket.id}:`, error);
    }
  }

  async getClosableTicket(guild: Guild, channelId: string, actor: GuildMember): Promise<Ticket> {
    const ticket = await this.requireActiveTicket(guild.id, channelId);
    const config = await this.store.getGuildConfig(guild.id);

    if (actor.id !== ticket.ownerId && !isStaff(actor, config)) {
      throw new UserError("Only the ticket owner or support staff can close this ticket.");
    }

    return ticket;
  }

  async addParticipant(
    guild: Guild,
    channelId: string,
    actor: GuildMember,
    target: GuildMember,
  ): Promise<Ticket> {
    const ticket = await this.requireActiveTicket(guild.id, channelId);
    const config = await this.requireConfig(guild.id);

    if (!isStaff(actor, config)) {
      throw new UserError("Only support staff can add members to a ticket.");
    }
    if (target.id === ticket.ownerId) {
      throw new UserError("That member already owns this ticket.");
    }
    if (target.id === guild.client.user?.id) {
      throw new UserError("The bot is already in this ticket.");
    }
    if (target.user.bot) {
      throw new UserError("Bots cannot be added to tickets.");
    }
    if (target.id === actor.id) {
      throw new UserError("You already have staff access to this ticket.");
    }
    if (target.id === guild.ownerId || isStaff(target, config)) {
      throw new UserError("That member can already access this ticket through their server permissions.");
    }

    const channel = await this.requireTextChannel(guild, ticket);
    if (channel.permissionOverwrites.cache.has(target.id)) {
      throw new UserError(`${target} has already been added to this ticket.`);
    }

    await channel.permissionOverwrites.edit(
      target.id,
      {
        ViewChannel: true,
        SendMessages: true,
        ReadMessageHistory: true,
        EmbedLinks: true,
        AttachFiles: true,
        AddReactions: true,
      },
      { reason: `Added to ticket #${formatTicketNumber(ticket.number)} by ${actor.user.tag}` },
    );

    return ticket;
  }

  async removeParticipant(
    guild: Guild,
    channelId: string,
    actor: GuildMember,
    targetId: string,
  ): Promise<Ticket> {
    const ticket = await this.requireActiveTicket(guild.id, channelId);
    const config = await this.requireConfig(guild.id);

    if (!isStaff(actor, config)) {
      throw new UserError("Only support staff can remove members from a ticket.");
    }
    if (targetId === ticket.ownerId) {
      throw new UserError("The ticket owner cannot be removed from their own ticket.");
    }
    if (targetId === guild.client.user?.id) {
      throw new UserError("The bot cannot be removed from a ticket.");
    }

    const channel = await this.requireTextChannel(guild, ticket);
    if (!channel.permissionOverwrites.cache.has(targetId)) {
      throw new UserError(
        "That member does not have an explicit invite to this ticket. If they are staff, they keep access through their role.",
      );
    }

    await channel.permissionOverwrites.delete(
      targetId,
      `Removed from ticket #${formatTicketNumber(ticket.number)} by ${actor.user.tag}`,
    );

    return ticket;
  }

  async renameTicket(
    guild: Guild,
    channelId: string,
    actor: GuildMember,
    rawName: string,
  ): Promise<{ name: string; changed: boolean }> {
    const ticket = await this.requireActiveTicket(guild.id, channelId);
    const config = await this.store.getGuildConfig(guild.id);

    if (actor.id !== ticket.ownerId && !isStaff(actor, config)) {
      throw new UserError("Only the ticket owner or support staff can rename this ticket.");
    }

    const name = toChannelSlug(rawName, 90);
    if (name.length === 0) {
      throw new UserError(
        "That name doesn't contain any usable letters or numbers. Try something like `billing-issue`.",
      );
    }

    const channel = await this.requireTextChannel(guild, ticket);
    if (channel.name === name) {
      return { name, changed: false };
    }

    await channel.setName(name, `Renamed by ${actor.user.tag}`);
    return { name, changed: true };
  }

  async closeTicket(
    guild: Guild,
    channelId: string,
    actor: GuildMember,
    rawReason: string,
  ): Promise<CloseTicketResult> {
    const ticket = await this.getClosableTicket(guild, channelId, actor);

    if (this.closingTickets.has(channelId)) {
      throw new UserError("This ticket is already being closed.");
    }
    this.closingTickets.add(channelId);

    try {
      return await this.performClose(guild, ticket, actor, rawReason);
    } finally {
      this.closingTickets.delete(channelId);
    }
  }

  /**
   * Called when a channel is deleted. If it belonged to an open ticket and was
   * not deleted by the close flow, the ticket is marked closed so the owner can
   * open a new one.
   */
  async handleChannelDeleted(channelId: string): Promise<void> {
    if (this.closingTickets.has(channelId)) return;

    const ticket = await this.store.getActiveTicketByChannel(channelId);
    if (!ticket) return;

    const previous = {
      status: ticket.status,
      closedAt: ticket.closedAt,
      closedBy: ticket.closedBy,
      closeReason: ticket.closeReason,
    };

    ticket.status = "closed";
    ticket.closedAt = new Date().toISOString();
    ticket.closedBy = null;
    ticket.closeReason = "Channel was deleted outside of the ticket close flow";

    try {
      await this.store.saveTicket(ticket);
    } catch (error) {
      Object.assign(ticket, previous);
      throw error;
    }
  }

  /**
   * Startup housekeeping: marks open tickets closed when their channels no
   * longer exist (for example, if channels were removed while the bot was
   * offline). Uses a single channel list fetch for the whole server.
   */
  async reconcileGuild(guild: Guild): Promise<void> {
    const activeTickets = await this.store.getActiveTicketsForGuild(guild.id);
    if (activeTickets.length === 0) return;

    let channels;
    try {
      channels = await guild.channels.fetch();
    } catch (error) {
      console.warn(`[ticket] Could not list channels for startup reconciliation in ${guild.id}:`, error);
      return;
    }

    const cleanup: {
      ticket: Ticket;
      previous: Pick<Ticket, "status" | "closedAt" | "closedBy" | "closeReason">;
    }[] = [];

    for (const ticket of activeTickets) {
      if (ticket.status !== "open") continue;
      const channel = channels.get(ticket.channelId);
      if (channel !== null && channel !== undefined) continue;

      cleanup.push({
        ticket,
        previous: {
          status: ticket.status,
          closedAt: ticket.closedAt,
          closedBy: ticket.closedBy,
          closeReason: ticket.closeReason,
        },
      });
      ticket.status = "closed";
      ticket.closedAt = new Date().toISOString();
      ticket.closedBy = null;
      ticket.closeReason = "Channel no longer exists";
    }

    if (cleanup.length === 0) return;

    try {
      for (const { ticket } of cleanup) {
        await this.store.saveTicket(ticket);
      }
      console.log(
        `[ticket] Marked ${cleanup.length} ticket(s) closed in guild ${guild.id} because their channels no longer exist.`,
      );
    } catch (error) {
      for (const { ticket, previous } of cleanup) {
        Object.assign(ticket, previous);
      }
      throw error;
    }
  }

  private async performClose(
    guild: Guild,
    ticket: Ticket,
    actor: GuildMember,
    rawReason: string,
  ): Promise<CloseTicketResult> {
    const config = await this.store.getGuildConfig(guild.id);
    const logChannelId = config?.logChannelId ?? null;
    const reason = rawReason.trim().slice(0, Limits.CloseReason) || null;

    let channel: TextChannel | null = null;
    try {
      const fetched = await guild.channels.fetch(ticket.channelId);
      if (fetched instanceof TextChannel) channel = fetched;
    } catch (error) {
      if (!isUnknownChannelError(error)) {
        console.error(`[ticket] Could not fetch ticket channel ${ticket.channelId} while closing:`, error);
        throw new UserError(
          "I couldn't access the ticket channel to close it. Please check my permissions and try again.",
        );
      }
    }

    if (!channel) {
      await this.applyClosedState(ticket, actor.id, reason);
      return {
        ticket,
        transcriptFileName: null,
        transcriptFilePath: null,
        messageCount: 0,
        logDelivered: false,
        logChannelId,
        channelExisted: false,
        deletionScheduled: false,
      };
    }

    let messages: Message[];
    try {
      messages = await fetchTranscriptMessages(channel, Limits.TranscriptMessages);
    } catch (error) {
      if (isUnknownChannelError(error)) {
        await this.applyClosedState(ticket, actor.id, reason);
        return {
          ticket,
          transcriptFileName: null,
          transcriptFilePath: null,
          messageCount: 0,
          logDelivered: false,
          logChannelId,
          channelExisted: false,
          deletionScheduled: false,
        };
      }

      console.error(`[ticket] Failed to fetch transcript messages for ${ticket.id}:`, error);
      throw new UserError(
        "I couldn't read this ticket's messages to build the transcript. Check my Read Message History permission and try again.",
      );
    }

    const generatedAt = new Date();
    const closedAt = generatedAt.toISOString();
    const [owner, claimedMember] = await Promise.all([
      guild.members.fetch(ticket.ownerId).catch(() => null),
      ticket.claimedBy ? guild.members.fetch(ticket.claimedBy).catch(() => null) : Promise.resolve(null),
    ]);

    const transcriptFileName = buildTranscriptFileName(ticket.number, channel.name, generatedAt);
    const transcriptHtml = renderTranscriptHtml({
      meta: {
        guildName: guild.name,
        guildId: guild.id,
        channelName: channel.name,
        ticketId: ticket.id,
        ticketNumber: ticket.number,
        subject: ticket.subject,
        ownerId: ticket.ownerId,
        ownerName: owner?.displayName ?? `Unknown member (${ticket.ownerId})`,
        claimedByName: ticket.claimedBy
          ? (claimedMember?.displayName ?? `Unknown member (${ticket.claimedBy})`)
          : null,
        createdAt: ticket.createdAt,
        closedAt,
        closedById: actor.id,
        closedByName: actor.displayName,
        closeReason: reason,
        generatedAt: closedAt,
        limitedHistory: messages.length >= Limits.TranscriptMessages,
      },
      entries: messages.map(messageToTranscriptEntry),
    });

    const transcriptFilePath = await this.saveTranscriptFile(transcriptFileName, transcriptHtml);
    await this.applyClosedState(ticket, actor.id, reason, closedAt);
    await this.refreshTicketMessage(guild, ticket);

    let logDelivered = false;
    if (logChannelId) {
      const logChannel = await fetchSendableChannel(guild, logChannelId);
      if (!logChannel) {
        console.warn(`[ticket] Configured log channel ${logChannelId} in guild ${guild.id} was not found.`);
      } else {
        try {
          await logChannel.send({
            embeds: [
              buildCloseLogEmbed(ticket, actor, {
                messageCount: messages.length,
                transcriptFileName,
              }),
            ],
            files: [
              new AttachmentBuilder(Buffer.from(transcriptHtml, "utf8"), {
                name: transcriptFileName,
                description: `Transcript for ticket #${formatTicketNumber(ticket.number)}`,
              }),
            ],
            allowedMentions: { parse: [] },
          });
          logDelivered = true;
        } catch (error) {
          console.error(`[ticket] Failed to post transcript for ${ticket.id} to log channel:`, error);
        }
      }
    }

    const me =
      guild.members.me ??
      (guild.client.user
        ? await guild.members.fetch(guild.client.user.id).catch(() => null)
        : null);
    const canDelete =
      me !== null &&
      (channel.permissionsFor(me)?.has(PermissionFlagsBits.ManageChannels) ?? false);

    await channel
      .send({
        embeds: [buildCloseNoticeEmbed(ticket, actor.id, reason, canDelete)],
        allowedMentions: { parse: [] },
      })
      .catch((error: unknown) => {
        console.warn(`[ticket] Failed to send the close notice in ${ticket.channelId}:`, error);
      });

    let deletionScheduled = false;
    if (canDelete) {
      deletionScheduled = true;
      const timer = setTimeout(() => {
        void this.deleteClosedChannel(channel, actor.user.tag);
      }, this.closeDelayMs);
      timer.unref();
    }

    return {
      ticket,
      transcriptFileName,
      transcriptFilePath,
      messageCount: messages.length,
      logDelivered,
      logChannelId,
      channelExisted: true,
      deletionScheduled,
    };
  }

  private async applyClosedState(
    ticket: Ticket,
    closedById: string,
    reason: string | null,
    closedAt: string = new Date().toISOString(),
  ): Promise<void> {
    const previous = {
      status: ticket.status,
      closedAt: ticket.closedAt,
      closedBy: ticket.closedBy,
      closeReason: ticket.closeReason,
    };

    ticket.status = "closed";
    ticket.closedAt = closedAt;
    ticket.closedBy = closedById;
    ticket.closeReason = reason;

    try {
      await this.store.saveTicket(ticket);
    } catch (error) {
      Object.assign(ticket, previous);
      throw error;
    }
  }

  private async saveTranscriptFile(fileName: string, html: string): Promise<string | null> {
    const filePath = path.join(this.transcriptsDir, fileName);
    try {
      await mkdir(this.transcriptsDir, { recursive: true });
      await writeFile(filePath, html, "utf8");
      return filePath;
    } catch (error) {
      console.error(`[ticket] Failed to save transcript backup to ${filePath}:`, error);
      return null;
    }
  }

  private async deleteClosedChannel(channel: TextChannel, closedByTag: string): Promise<void> {
    try {
      let current;
      try {
        current = await channel.guild.channels.fetch(channel.id);
      } catch (error) {
        if (isUnknownChannelError(error)) return;
        throw error;
      }
      if (current === null) return;
      await current.delete(`Ticket closed by ${closedByTag}`);
    } catch (error) {
      console.error(`[ticket] Failed to delete closed ticket channel ${channel.id}:`, error);
      await channel
        .send({
          content:
            "This ticket is closed, but I couldn't delete the channel automatically. A staff member can remove it manually.",
          allowedMentions: { parse: [] },
        })
        .catch(() => undefined);
    }
  }

  private async requireActiveTicket(guildId: string, channelId: string): Promise<Ticket> {
    if (this.closingTickets.has(channelId)) {
      throw new UserError("This ticket is already being closed.");
    }

    const ticket = await this.store.getActiveTicketByChannel(channelId);
    if (ticket && ticket.guildId === guildId) return ticket;

    const existing = await this.store.getTicketByChannel(channelId);
    if (existing?.status === "closed") {
      throw new UserError("This ticket has already been closed.");
    }
    throw new UserError("This channel isn't an open ticket.");
  }

  private async requireTextChannel(guild: Guild, ticket: Ticket): Promise<TextChannel> {
    const channel = await guild.channels.fetch(ticket.channelId).catch(() => null);
    if (!(channel instanceof TextChannel)) {
      throw new UserError("I can't find this ticket's channel. It may have been deleted.");
    }
    return channel;
  }

  /**
   * Cleans up open ticket records whose channels were deleted while the bot was
   * offline, so users are not blocked from opening a new ticket.
   */
  private async reconcileUserTickets(guild: Guild, userId: string): Promise<void> {
    const activeTickets = await this.store.getActiveTicketsForUser(guild.id, userId);
    if (activeTickets.length === 0) return;

    const cleanup: {
      ticket: Ticket;
      previous: Pick<Ticket, "status" | "closedAt" | "closedBy" | "closeReason">;
    }[] = [];

    for (const ticket of activeTickets) {
      if (ticket.status !== "open") continue;

      let channel: unknown;
      try {
        channel = await guild.channels.fetch(ticket.channelId);
      } catch (error) {
        console.warn(`[ticket] Could not check ticket channel ${ticket.channelId}:`, error);
        continue;
      }

      if (channel === null) {
        cleanup.push({
          ticket,
          previous: {
            status: ticket.status,
            closedAt: ticket.closedAt,
            closedBy: ticket.closedBy,
            closeReason: ticket.closeReason,
          },
        });
        ticket.status = "closed";
        ticket.closedAt = new Date().toISOString();
        ticket.closedBy = null;
        ticket.closeReason = "Channel no longer exists";
      }
    }

    if (cleanup.length === 0) return;

    try {
      for (const { ticket } of cleanup) {
        await this.store.saveTicket(ticket);
      }
    } catch (error) {
      for (const { ticket, previous } of cleanup) {
        Object.assign(ticket, previous);
      }
      throw error;
    }
  }
}
