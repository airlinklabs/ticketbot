/**
 * Permission checks for server administration and ticket staff.
 *
 * Checks combine Discord permissions with the server's configured staff role,
 * so staff access works even when individual channel overwrites differ.
 */
import { PermissionFlagsBits, type GuildMember } from "discord.js";
import type { GuildConfig } from "./types.js";

/** Server managers can configure the bot and see administrative views. */
export function isAdministrator(member: GuildMember): boolean {
  return (
    // Administrators implicitly have every permission.
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    // Manage Server is the explicit "manage this server" permission.
    member.permissions.has(PermissionFlagsBits.ManageGuild)
  );
}

/**
 * Staff are administrators, members with Manage Channels, or holders of the
 * configured staff role. Staff can claim tickets and manage their channels.
 */
export function isStaff(member: GuildMember, config: GuildConfig | undefined): boolean {
  // Server managers and channel managers automatically count as staff.
  if (isAdministrator(member)) return true;
  if (member.permissions.has(PermissionFlagsBits.ManageChannels)) return true;
  // Configured staff role membership is checked from the cached member roles.
  return config !== undefined && member.roles.cache.has(config.staffRoleId);
}
