/**
 * Slash-command definition for `/ticket`.
 *
 * This builder is the single source of truth for command registration
 * (deployer) and Discord's option/autocomplete expectations. Each subcommand
 * maps to a handler branch in `interactions.ts`.
 */
import {
  ApplicationIntegrationType,
  ChannelType,
  InteractionContextType,
  SlashCommandBuilder,
} from "discord.js";
import { Limits } from "./constants.js";

export const ticketCommand = new SlashCommandBuilder()
  .setName("ticket")
  .setDescription("Open, manage, and configure support tickets")
  // Guild-only context and guild-install integration: ticket channels require a server.
  .setContexts(InteractionContextType.Guild)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
  // Staff-only flow to create a ticket owned by another member.
  .addSubcommand((subcommand) =>
    subcommand
      .setName("open")
      .setDescription("Open a ticket on behalf of another member (staff only)")
      .addUserOption((option) =>
        option
          .setName("user")
          .setDescription("Member who will own the ticket")
          .setRequired(true),
      )
      .addStringOption((option) =>
        option
          .setName("subject")
          .setDescription("Ticket subject")
          .setMinLength(1)
          .setMaxLength(Limits.Subject)
          .setRequired(true),
      )
      .addStringOption((option) =>
        option
          .setName("details")
          .setDescription("Optional details for the ticket")
          .setMaxLength(Limits.Details)
          .setRequired(false),
      ),
  )
  // Posts the persistent panel embed with the "Open Ticket" button.
  .addSubcommand((subcommand) =>
    subcommand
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
  )
  // Per-server configuration; omitted options preserve existing values.
  .addSubcommand((subcommand) =>
    subcommand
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
      ),
  )
  // Close the ticket in the current channel (owner or staff).
  .addSubcommand((subcommand) =>
    subcommand
      .setName("close")
      .setDescription("Close the current ticket and save a transcript")
      .addStringOption((option) =>
        option
          .setName("reason")
          .setDescription("Reason shown in the transcript and log")
          .setMaxLength(Limits.CloseReason)
          .setRequired(false),
      ),
  )
  // Staff claim/unclaim toggle for the ticket in the current channel.
  .addSubcommand((subcommand) =>
    subcommand.setName("claim").setDescription("Claim or unclaim the current ticket"),
  )
  // Grant an additional member explicit access to the ticket channel.
  .addSubcommand((subcommand) =>
    subcommand
      .setName("add")
      .setDescription("Give another member access to the current ticket")
      .addUserOption((option) =>
        option.setName("user").setDescription("Member to add").setRequired(true),
      ),
  )
  // Revoke an explicitly added member's channel access.
  .addSubcommand((subcommand) =>
    subcommand
      .setName("remove")
      .setDescription("Remove an added member's access to the current ticket")
      .addUserOption((option) =>
        option.setName("user").setDescription("Member to remove").setRequired(true),
      ),
  )
  // Rename the ticket channel using a sanitized slug; omitting `name` opens
  // the rename modal so the name can be entered interactively.
  .addSubcommand((subcommand) =>
    subcommand
      .setName("rename")
      .setDescription("Rename the current ticket channel (opens a form if no name is given)")
      .addStringOption((option) =>
        option
          .setName("name")
          .setDescription("New channel name, e.g. billing-issue (leave empty to use a form)")
          .setMinLength(1)
          .setMaxLength(90)
          .setRequired(false),
      ),
  )
  // Show aggregate ticket counts for staff/administration.
  .addSubcommand((subcommand) =>
    subcommand.setName("stats").setDescription("Show ticket statistics for this server"),
  );
