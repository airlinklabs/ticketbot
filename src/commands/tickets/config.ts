/**
 * `/ticket config` — configure per-server ticket settings.
 */
import {
  CategoryChannel,
  ChannelType,
  MessageFlags,
  type ChatInputCommandInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { isSendableGuildChannel } from "../../channels.js";
import { fetchActor, type BotContext } from "../../context.js";
import { buildConfigEmbed } from "../../embeds/index.js";
import { UserError } from "../../errors.js";
import { isAdministrator } from "../../permissions.js";
import { DEFAULT_MAX_OPEN_PER_USER, type GuildConfig } from "../../types.js";

/** Builds the `/ticket config` subcommand definition. */
export function configSubcommand(): SlashCommandSubcommandBuilder {
  return new SlashCommandSubcommandBuilder()
    .setName("config")
    .setDescription("Configure staff roles, category, logs, and ticket limits")
    .addRoleOption((option) =>
      option.setName("staff_role").setDescription("Role that can view and manage tickets").setRequired(true),
    )
    .addChannelOption((option) =>
      option
        .setName("category")
        .setDescription("Category where new ticket channels are created")
        .addChannelTypes(ChannelType.GuildCategory)
        .setRequired(false),
    )
    .addChannelOption((option) =>
      option
        .setName("log_channel")
        .setDescription("Channel that receives transcripts and close logs")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false),
    )
    .addIntegerOption((option) =>
      option
        .setName("max_open")
        .setDescription("How many tickets one member can have open at once (default 1)")
        .setMinValue(1)
        .setMaxValue(10)
        .setRequired(false),
    )
    .addBooleanOption((option) =>
      option
        .setName("clear_category")
        .setDescription("Create future tickets at the server root instead of a category")
        .setRequired(false),
    )
    .addBooleanOption((option) =>
      option
        .setName("clear_log")
        .setDescription("Stop posting closed ticket transcripts to a log channel")
        .setRequired(false),
    );
}

/** Handles `/ticket config`: validates options and upserts the guild configuration. */
export async function handleConfigCommand(
  interaction: ChatInputCommandInteraction<"cached">,
  context: BotContext,
): Promise<void> {
  const { guild } = interaction;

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
}
