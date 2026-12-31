/**
 * `/ticket panel` — post the persistent panel members use to open tickets.
 */
import {
  ChannelType,
  MessageFlags,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { defineSubcommand } from "../types.js";
import { isSendableGuildChannel } from "../../channels.js";
import { fetchActor } from "../../context.js";
import { buildPanelEmbed, buildPanelPostedEmbed } from "../../embeds/index.js";
import { UserError } from "../../errors.js";
import { isAdministrator } from "../../permissions.js";
import { buildPanelRow } from "../../buttons/index.js";

/** `/ticket panel` subcommand definition and handler. */
export const subcommand = defineSubcommand({
  order: 20,
  data: new SlashCommandSubcommandBuilder()
    .setName("panel")
    .setDescription("Post the ticket panel so members can open tickets")
    .addChannelOption((option) =>
      option
        .setName("channel")
        .setDescription("Where to post the panel (defaults to the current channel)")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("title")
        .setDescription("Custom embed title")
        .setMaxLength(256)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("description")
        .setDescription("Custom embed description")
        .setMaxLength(2000)
        .setRequired(false),
    ),
  async execute(interaction, _context) {
    const { guild } = interaction;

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
  },
});
