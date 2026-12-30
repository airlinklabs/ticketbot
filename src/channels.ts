/**
 * Channel helpers shared by interactions, ticket service, and logging code.
 *
 * The bot only posts to guild text/announcement channels. Centralizing the
 * check here keeps every caller from duplicating `instanceof` checks and makes
 * sure unsupported channel types (voice, category, forum, etc.) are ignored.
 */
import { NewsChannel, TextChannel, type Guild } from "discord.js";

/** Guild channels that support sending regular messages and embeds. */
export type SendableGuildChannel = TextChannel | NewsChannel;

/**
 * Runtime type guard for channels the bot is allowed to send messages to.
 * Uses Discord.js class instances rather than channel type numbers so it stays
 * reliable across library versions.
 */
export function isSendableGuildChannel(channel: unknown): channel is SendableGuildChannel {
  return channel instanceof TextChannel || channel instanceof NewsChannel;
}

/**
 * Fetches a channel from the Discord API and returns it only when it is a
 * sendable guild channel. Missing channels, deleted channels, permission
 * failures, and non-text channels all collapse to `null` so callers can treat
 * an unavailable log channel as optional.
 */
export async function fetchSendableChannel(
  guild: Guild,
  channelId: string,
): Promise<SendableGuildChannel | null> {
  try {
    const channel = await guild.channels.fetch(channelId);
    return isSendableGuildChannel(channel) ? channel : null;
  } catch {
    // A removed channel or missing permission should not crash ticket flows.
    return null;
  }
}
