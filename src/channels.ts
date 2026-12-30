import { NewsChannel, TextChannel, type Guild } from "discord.js";

export type SendableGuildChannel = TextChannel | NewsChannel;

export function isSendableGuildChannel(channel: unknown): channel is SendableGuildChannel {
  return channel instanceof TextChannel || channel instanceof NewsChannel;
}

export async function fetchSendableChannel(
  guild: Guild,
  channelId: string,
): Promise<SendableGuildChannel | null> {
  try {
    const channel = await guild.channels.fetch(channelId);
    return isSendableGuildChannel(channel) ? channel : null;
  } catch {
    return null;
  }
}
