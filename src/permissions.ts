import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { GuildConfig } from "./types.js";

/** Server managers can configure the bot and see administrative views. */
export function isAdministrator(member: GuildMember): boolean {
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  );
}

/**
 * Staff are administrators, members with Manage Channels, or holders of the
 * configured staff role. Staff can claim tickets and manage their channels.
 */
export function isStaff(member: GuildMember, config: GuildConfig | undefined): boolean {
  if (isAdministrator(member)) return true;
  if (member.permissions.has(PermissionFlagsBits.ManageChannels)) return true;
  return config !== undefined && member.roles.cache.has(config.staffRoleId);
}
