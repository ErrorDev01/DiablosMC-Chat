// 24/7 mode: remembers the voice channel in the database and keeps the bot in it,
// including after restarts, disconnects and Lavalink node drops.

import { PermissionFlagsBits } from 'discord.js';
import { logger } from '../../utils/logger.js';
import { botHasPermission } from '../../utils/permissionGuard.js';
import { getGuildMusicData } from './playerStore.js';

const CHECK_INTERVAL_MS = 30 * 1000;
const stayKey = (guildId) => `guild:${guildId}:music247`;

export async function saveStayChannel(client, guildId, voiceChannelId, textChannelId) {
    await client.db.set(stayKey(guildId), { voiceChannelId, textChannelId });
}

export async function getStayChannel(client, guildId) {
    return client.db.get(stayKey(guildId), null);
}

export async function clearStayChannel(client, guildId) {
    await client.db.delete(stayKey(guildId));
}

export async function keepInVoice(client, guild) {
    const saved = await getStayChannel(client, guild.id);
    if (!saved?.voiceChannelId) {
        return;
    }

    const guildData = getGuildMusicData(guild.id);
    guildData.twentyFourSeven = true;

    const player = client.riffy.players.get(guild.id);
    const currentChannelId = guild.members.me?.voice?.channelId;

    if (player && currentChannelId) {
        // Follow the bot if someone moved it to another channel.
        if (currentChannelId !== saved.voiceChannelId) {
            await saveStayChannel(client, guild.id, currentChannelId, saved.textChannelId);
        }
        return;
    }

    const channel = guild.channels.cache.get(saved.voiceChannelId);
    if (!channel || !botHasPermission(channel, [PermissionFlagsBits.Connect, PermissionFlagsBits.Speak])) {
        return;
    }

    if (![...client.riffy.nodeMap.values()].some((node) => node.connected)) {
        return;
    }

    player?.destroy();
    client.riffy.createConnection({
        guildId: guild.id,
        voiceChannel: channel.id,
        textChannel: saved.textChannelId,
        deaf: true,
    });
    guildData.playerChannelId = saved.textChannelId;
    logger.info(`24/7 mode: rejoined voice channel ${channel.id} in guild ${guild.id}`);
}

export function startStayMonitor(client) {
    const checkAll = async () => {
        for (const guild of client.guilds.cache.values()) {
            try {
                await keepInVoice(client, guild);
            } catch (error) {
                logger.warn(`24/7 rejoin failed in guild ${guild.id}: ${error.message}`);
            }
        }
    };

    setInterval(checkAll, CHECK_INTERVAL_MS).unref();
    // Rejoin as soon as the first node is up instead of waiting for the interval.
    client.riffy.once('nodeConnect', () => setTimeout(checkAll, 2000));
}
