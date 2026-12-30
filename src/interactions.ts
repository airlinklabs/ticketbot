/**
 * Discord interaction routing and handlers.
 *
 * All slash commands (`/ticket ...`), panel/button clicks, and modal submits
 * enter through `handleInteraction`. Handlers fetch/validate the acting member,
 * check permissions, then delegate state changes to `TicketService` or
 * `TicketStore`. Expected problems are thrown as `UserError` so the index.ts
 * error boundary can show a safe message to the user.
 */
import {
  CategoryChannel,
  MessageFlags,
  type BaseInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  type ModalSubmitInteraction,
} from "discord.js";
import { isSendableGuildChannel } from "./channels.js";
import { CustomIds, InputIds, normalizeCustomId } from "./constants.js";
import { UserError } from "./errors.js";
import { isAdministrator, isStaff } from "./permissions.js";
import type { TicketService } from "./service.js";
import type { TicketStore } from "./store.js";
import { DEFAULT_MAX_OPEN_PER_USER, type GuildConfig } from "./types.js";
import {
  buildCloseModal,
  buildCloseResultEmbed,
  buildConfigEmbed,
  buildErrorEmbed,
  buildOpenModal,
  buildPanelEmbed,
  buildPanelPostedEmbed,
  buildPanelRow,
  buildRenameModal,
  buildStatsEmbed,
  buildTicketButtons,
  buildTicketEmbed,
  buildTicketOpenedEmbed,
} from "./ui.js";
import { formatTicketNumber } from "./utils.js";

/** Dependencies injected into every interaction handler. */
export interface BotContext {
  store: TicketStore;
  service: TicketService;
}

/**
 * Fetches the interacting member from the guild.
 * Discord interactions include user data even after a member leaves, so this
 * also guarantees role/permission checks have a live GuildMember to inspect.
 */
async function fetchActor(guild: Guild, userId: string): Promise<GuildMember> {
  try {
    return await guild.members.fetch(userId);
  } catch {
    throw new UserError("I couldn't verify your membership in this server. Please try again.");
  }
}

/**
 * Reads an optional text input from a modal.
 * Discord throws when a component ID is missing, so expected optional/failed
 * lookups collapse to an empty string instead of aborting the interaction.
 */
function getOptionalTextInput(interaction: ModalSubmitInteraction, customId: string): string {
  try {
    return interaction.fields.getTextInputValue(customId).trim();
  } catch {
    return "";
  }
}

/** Top-level interaction dispatcher used by the client's InteractionCreate event. */
export async function handleInteraction(
  interaction: BaseInteraction,
  context: BotContext,
): Promise<void> {
  // Slash commands (currently only /ticket).
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === "ticket") {
      await handleTicketCommand(interaction, context);
    }
    return;
  }

  // Persistent ticket panel and ticket-control buttons.
  if (interaction.isButton()) {
    await handleButtonInteraction(interaction, context);
    return;
  }

  // Open/close/rename modals; unknown modals are ignored. Legacy IDs are
  // normalized before dispatching so old messages keep working.
  if (interaction.isModalSubmit()) {
    const customId = normalizeCustomId(interaction.customId);
    if (
      customId === CustomIds.OpenModal ||
      customId === CustomIds.CloseModal ||
      customId === CustomIds.RenameModal
    ) {
      await handleModalSubmit(interaction, context);
    }
  }
}

/** Handles every `/ticket` subcommand, routing to its corresponding flow. */
async function handleTicketCommand(
  interaction: ChatInputCommandInteraction,
  context: BotContext,
): Promise<void> {
  // All ticket features rely on server channels/roles, so reject DMs.
  if (!interaction.inCachedGuild()) {
    throw new UserError("The `/ticket` command can only be used inside a server.");
  }

  const { guild } = interaction;
  const subcommand = interaction.options.getSubcommand(true);

  switch (subcommand) {
    case "open": {
      // Staff-only: open a ticket owned by another (non-bot) member.
      const actor = await fetchActor(guild, interaction.user.id);
      const config = await context.store.getGuildConfig(guild.id);
      if (!isStaff(actor, config)) {
        throw new UserError("Only support staff can open tickets on behalf of other members.");
      }

      const targetUser = interaction.options.getUser("user", true);
      if (targetUser.bot) {
        throw new UserError("Tickets cannot be opened for bots.");
      }
      const target = await guild.members.fetch(targetUser.id).catch(() => null);
      if (!target) {
        throw new UserError("I couldn't find that member in this server.");
      }

      const subject = interaction.options.getString("subject", true);
      const details = interaction.options.getString("details") ?? "";

      // Defer because channel creation can take longer than Discord's 3s reply window.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const ticket = await context.service.openTicket(guild, target, subject, details, {
        openedById: actor.id,
      });
      await interaction.editReply({
        embeds: [buildTicketOpenedEmbed(ticket, actor.id)],
        allowedMentions: { parse: [] },
      });
      return;
    }

    case "panel": {
      // Server managers post the persistent Open Ticket panel to a channel.
      const actor = await fetchActor(guild, interaction.user.id);
      if (!isAdministrator(actor)) {
        throw new UserError("You need the **Manage Server** permission to post the ticket panel.");
      }

      const selectedChannel = interaction.options.getChannel("channel");
      const targetChannel = selectedChannel ?? interaction.channel;
      if (!isSendableGuildChannel(targetChannel)) {
        throw new UserError("Choose a text or announcement channel for the ticket panel.");
      }

      const title = interaction.options.getString("title");
      const description = interaction.options.getString("description");

      // Send the public panel first; only confirm to the invoker after it succeeds.
      await targetChannel.send({
        embeds: [buildPanelEmbed(title, description)],
        components: [buildPanelRow()],
        allowedMentions: { parse: [] },
      });

      await interaction.reply({
        embeds: [buildPanelPostedEmbed(targetChannel.id)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    case "config": {
      // Server managers configure staff role, category, log channel, and limits.
      const actor = await fetchActor(guild, interaction.user.id);
      if (!isAdministrator(actor)) {
        throw new UserError("You need the **Manage Server** permission to configure tickets.");
      }

      // Validate the staff role cannot be @everyone or an integration-managed role.
      const staffRole = interaction.options.getRole("staff_role", true);
      if (staffRole.id === guild.id) {
        throw new UserError("The @everyone role cannot be used as the staff role.");
      }
      if (staffRole.managed) {
        throw new UserError("Choose a regular role, not a role managed by an integration or bot.");
      }

      // Channels must be the type the bot actually supports for that purpose.
      const category = interaction.options.getChannel("category");
      if (category !== null && !(category instanceof CategoryChannel)) {
        throw new UserError("The ticket category must be a server category.");
      }

      const logChannel = interaction.options.getChannel("log_channel");
      if (logChannel !== null && !isSendableGuildChannel(logChannel)) {
        throw new UserError("The log channel must be a text or announcement channel.");
      }

      const maxOpen = interaction.options.getInteger("max_open");
      const clearCategory = interaction.options.getBoolean("clear_category") ?? false;
      const clearLog = interaction.options.getBoolean("clear_log") ?? false;
      // Passing both a channel and its "clear" flag is ambiguous, so reject it.
      if (clearCategory && category !== null) {
        throw new UserError("Choose either a ticket `category` or `clear_category`, not both.");
      }
      if (clearLog && logChannel !== null) {
        throw new UserError("Choose either a `log_channel` or `clear_log`, not both.");
      }

      // Omitted options preserve previous values; clear flags reset to null.
      const previous = await context.store.getGuildConfig(guild.id);
      const config: GuildConfig = {
        staffRoleId: staffRole.id,
        categoryId: clearCategory ? null : (category?.id ?? previous?.categoryId ?? null),
        logChannelId: clearLog ? null : (logChannel?.id ?? previous?.logChannelId ?? null),
        maxOpenPerUser: maxOpen ?? previous?.maxOpenPerUser ?? DEFAULT_MAX_OPEN_PER_USER,
      };

      await context.store.setGuildConfig(guild.id, config);

      await interaction.reply({
        embeds: [buildConfigEmbed(config, previous !== undefined)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    case "close": {
      // Close the ticket in the current channel (owner or staff).
      const actor = await fetchActor(guild, interaction.user.id);
      const reason = interaction.options.getString("reason") ?? "";

      // Check access before deferring so non-members of the ticket get a clear error.
      await context.service.getClosableTicket(guild, interaction.channelId, actor);

      // Transcript capture and deletion scheduling can take a few seconds.
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const result = await context.service.closeTicket(guild, interaction.channelId, actor, reason);
      await interaction.editReply({ embeds: [buildCloseResultEmbed(result)] });
      return;
    }

    case "claim": {
      // Staff claim/unclaim toggle, also synced onto the ticket intro message.
      const actor = await fetchActor(guild, interaction.user.id);
      const { ticket, unclaiming } = await context.service.claimTicket(
        guild,
        interaction.channelId,
        actor,
      );
      await context.service.refreshTicketMessage(guild, ticket);

      await interaction.reply({
        content: unclaiming
          ? `You unclaimed ticket #${formatTicketNumber(ticket.number)}.`
          : `You claimed ticket #${formatTicketNumber(ticket.number)}.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    case "add": {
      // Grant another member explicit overwrite access to the ticket channel.
      const actor = await fetchActor(guild, interaction.user.id);
      const targetUser = interaction.options.getUser("user", true);
      const target = await guild.members.fetch(targetUser.id).catch(() => null);
      if (!target) {
        throw new UserError("I couldn't find that member in this server.");
      }

      const ticket = await context.service.addParticipant(guild, interaction.channelId, actor, target);
      await interaction.reply({
        content: `${target} was added to ticket #${formatTicketNumber(ticket.number)} by ${actor}.`,
        // Only the added member is pinged; prevents accidental @everyone mentions.
        allowedMentions: { users: [target.id] },
      });
      return;
    }

    case "remove": {
      // Revoke a previously added member's access to the ticket channel.
      const actor = await fetchActor(guild, interaction.user.id);
      const targetUser = interaction.options.getUser("user", true);
      const ticket = await context.service.removeParticipant(
        guild,
        interaction.channelId,
        actor,
        targetUser.id,
      );

      await interaction.reply({
        content: `Removed <@${targetUser.id}> from ticket #${formatTicketNumber(ticket.number)}.`,
        allowedMentions: { parse: [] },
      });
      return;
    }

    case "rename": {
      // With no `name` option, open the rename modal instead of renaming.
      // Validate ticket access first so non-owners can't open the form.
      const actor = await fetchActor(guild, interaction.user.id);
      const rawName = interaction.options.getString("name");
      if (rawName === null) {
        const ticket = await context.service.getClosableTicket(
          guild,
          interaction.channelId,
          actor,
        );
        await interaction.showModal(buildRenameModal(ticket));
        return;
      }

      // Direct rename path using a sanitized slug generated by the service.
      const result = await context.service.renameTicket(guild, interaction.channelId, actor, rawName);

      if (!result.changed) {
        await interaction.reply({
          content: `This ticket is already named \`${result.name}\`.`,
          flags: MessageFlags.Ephemeral,
        });
      } else {
        await interaction.reply({ content: `Renamed this ticket to \`${result.name}\`.` });
      }
      return;
    }

    case "stats": {
      // Staff-only aggregate ticket counts for the server.
      const actor = await fetchActor(guild, interaction.user.id);
      const config = await context.store.getGuildConfig(guild.id);
      if (!isStaff(actor, config)) {
        throw new UserError("Only support staff or server managers can view ticket statistics.");
      }

      await interaction.reply({
        embeds: [buildStatsEmbed(await context.store.getStats(guild.id))],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    default:
      throw new Error(`Unknown /ticket subcommand: ${subcommand}`);
  }
}

/** Handles persistent button clicks on the panel and inside ticket channels. */
async function handleButtonInteraction(
  interaction: ButtonInteraction,
  context: BotContext,
): Promise<void> {
  // Normalize legacy `ticket:*` IDs to current IDs before routing.
  const customId = normalizeCustomId(interaction.customId);
  const isLegacy = customId !== interaction.customId;

  switch (customId) {
    case CustomIds.OpenButton: {
      // Panel button only opens the form; the modal submit creates the ticket.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be opened inside a server.");
      }
      // Migrate old panel messages to the new button ID when they are clicked.
      if (isLegacy) {
        await interaction.message
          .edit({ components: [buildPanelRow()] })
          .catch((error: unknown) => {
            console.warn("[ticket] Could not migrate a legacy panel message:", error);
          });
      }
      await interaction.showModal(buildOpenModal());
      return;
    }

    case CustomIds.ClaimButton: {
      // Toggle claim state and update the message the button lives on.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be managed inside a server.");
      }

      const actor = await fetchActor(interaction.guild, interaction.user.id);
      const { ticket, unclaiming } = await context.service.claimTicket(
        interaction.guild,
        interaction.channelId,
        actor,
      );

      await interaction.update({
        embeds: [buildTicketEmbed(ticket)],
        components: buildTicketButtons(ticket),
        allowedMentions: { parse: [] },
      });

      if (unclaiming) {
        console.log(`[ticket] ${actor.user.tag} unclaimed ${ticket.id}`);
      }
      return;
    }

    case CustomIds.CloseButton: {
      // Validate access before opening the close-reason modal.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be managed inside a server.");
      }

      const actor = await fetchActor(interaction.guild, interaction.user.id);
      const ticket = await context.service.getClosableTicket(
        interaction.guild,
        interaction.channelId,
        actor,
      );
      // Refresh legacy control messages so their buttons get the new IDs.
      if (isLegacy) {
        await context.service.refreshTicketMessage(interaction.guild, ticket);
      }
      await interaction.showModal(buildCloseModal(ticket));
      return;
    }

    case CustomIds.RenameButton: {
      // Validate owner/staff access before opening the rename modal.
      if (!interaction.inCachedGuild()) {
        throw new UserError("Tickets can only be managed inside a server.");
      }

      const actor = await fetchActor(interaction.guild, interaction.user.id);
      const ticket = await context.service.getClosableTicket(
        interaction.guild,
        interaction.channelId,
        actor,
      );
      if (isLegacy) {
        await context.service.refreshTicketMessage(interaction.guild, ticket);
      }
      await interaction.showModal(buildRenameModal(ticket));
      return;
    }

    default:
      // Ignore buttons belonging to other bots/features.
      return;
  }
}

/** Handles submission of the open-ticket, close-ticket, and rename modals. */
async function handleModalSubmit(
  interaction: ModalSubmitInteraction,
  context: BotContext,
): Promise<void> {
  if (!interaction.inCachedGuild()) {
    throw new UserError("Tickets can only be managed inside a server.");
  }

  const { guild } = interaction;
  const customId = normalizeCustomId(interaction.customId);

  if (customId === CustomIds.OpenModal) {
    // Create a ticket owned by the member who submitted the open modal.
    const subject = getOptionalTextInput(interaction, InputIds.Subject);
    const details = getOptionalTextInput(interaction, InputIds.Details);
    const actor = await fetchActor(guild, interaction.user.id);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const ticket = await context.service.openTicket(guild, actor, subject, details);
    await interaction.editReply({ embeds: [buildTicketOpenedEmbed(ticket)] });
    return;
  }

  if (customId === CustomIds.CloseModal) {
    // Close the ticket for the channel the modal was opened from.
    const reason = getOptionalTextInput(interaction, InputIds.CloseReason);
    const actor = await fetchActor(guild, interaction.user.id);
    const channelId = interaction.channelId;
    if (!channelId) {
      throw new UserError("This ticket close form must be submitted from inside the ticket channel.");
    }

    // Validate before deferring. The service re-checks inside closeTicket in case
    // the ticket changes state while Discord delivers the interaction.
    await context.service.getClosableTicket(guild, channelId, actor);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await context.service.closeTicket(guild, channelId, actor, reason);
    await interaction.editReply({ embeds: [buildCloseResultEmbed(result)] });
    return;
  }

  if (customId === CustomIds.RenameModal) {
    // Rename the ticket using the name submitted in the modal.
    const rawName = getOptionalTextInput(interaction, InputIds.Rename);
    const actor = await fetchActor(guild, interaction.user.id);
    const channelId = interaction.channelId;
    if (!channelId) {
      throw new UserError("This rename form must be submitted from inside the ticket channel.");
    }

    // Validate before deferring so permission/closed-ticket errors appear clearly.
    await context.service.getClosableTicket(guild, channelId, actor);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await context.service.renameTicket(guild, channelId, actor, rawName);
    await interaction.editReply({
      content: result.changed
        ? `Renamed this ticket to \`${result.name}\`.`
        : `This ticket is already named \`${result.name}\`.`,
    });
  }
}

/**
 * Sends a user-safe error response for any interaction that failed. Unexpected
 * errors are logged in full but never exposed to Discord users.
 */
export async function respondWithError(interaction: BaseInteraction, error: unknown): Promise<void> {
  // Only expected UserErrors are safe to show verbatim; log everything else.
  if (!(error instanceof UserError)) {
    console.error("[ticket] Unexpected interaction error:", error);
  }

  // Some interactions (for example autocomplete) cannot receive a response.
  if (!interaction.isRepliable()) return;

  const message =
    error instanceof UserError
      ? error.message
      : "Something went wrong while processing that. Please try again in a moment.";
  const payload = {
    embeds: [buildErrorEmbed(message)],
    flags: MessageFlags.Ephemeral,
  } as const;

  try {
    // Choose the correct acknowledgement method based on current reply state:
    // deferred buttons already consumed the original message, so follow up;
    // deferred slash commands/modals can edit their placeholder reply.
    if (interaction.deferred) {
      if (interaction.isButton() || interaction.isAnySelectMenu()) {
        await interaction.followUp(payload);
      } else {
        await interaction.editReply({ embeds: payload.embeds });
      }
    } else if (interaction.replied) {
      await interaction.followUp(payload);
    } else {
      await interaction.reply(payload);
    }
  } catch (responseError) {
    // Never let a failed error reply crash the process/interaction loop.
    console.error("[ticket] Failed to send an error response to Discord:", responseError);
  }
}
