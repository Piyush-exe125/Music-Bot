import { LavalinkManager } from 'lavalink-client';

export const MAX_QUEUE = 200;
export const MAX_IMPORT = 50;
export const allowedHosts = new Set([
  'www.youtube.com', 'youtube.com', 'music.youtube.com', 'm.youtube.com', 'youtu.be',
  'soundcloud.com', 'www.soundcloud.com', 'on.soundcloud.com',
  'open.spotify.com', 'music.apple.com', 'www.deezer.com', 'deezer.com',
]);

export class MusicError extends Error {}

export function validateQuery(input) {
  const query = input.trim();
  if (!query || query.length > 300) throw new MusicError('Song name ya valid music link enter karo.');
  if (/^[a-z][a-z\d+.-]*:/i.test(query) || query.startsWith('//')) {
    let url;
    try { url = new URL(query); } catch {}
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !allowedHosts.has(url.hostname)) {
      throw new MusicError('Supported HTTPS links use karo — YouTube, SoundCloud, Spotify, Apple Music ya Deezer.');
    }
  }
  return query;
}

export function serialByGuild() {
  const active = new Map();
  return (guild, work) => {
    if (active.size >= 100 && !active.has(guild)) throw new MusicError('Bot busy hai. Thodi der baad try karo.');
    const previous = active.get(guild);
    const count = (previous?.count ?? 0) + 1;
    if (count > 5) throw new MusicError('Is server mein kaafi music actions pending hain.');
    const promise = (previous?.promise ?? Promise.resolve()).catch(() => {}).then(work);
    const entry = previous ?? { count: 0, promise };
    entry.count = count;
    entry.promise = promise;
    active.set(guild, entry);
    return promise.finally(() => {
      entry.count--;
      if (!entry.count) active.delete(guild);
    });
  };
}

export function hasDjAccess(member, settings) {
  return member.permissions.has('ManageGuild') || Boolean(settings.dj_role && member.roles.cache.has(settings.dj_role));
}

export function voteRequired(listeners) {
  return Math.max(1, Math.floor(listeners / 2) + 1);
}

export function audioManager(client, config, storage) {
  const manager = new LavalinkManager({
    nodes: [{
      id: 'primary',
      host: config.hostname,
      port: Number(config.port || (config.protocol === 'https:' ? 443 : 80)),
      secure: config.protocol === 'https:',
      authorization: process.env.LAVALINK_PASSWORD,
      requestSignalTimeoutMS: 9000,
      retryAmount: 10,
      retryDelay: 4000,
    }],
    sendToShard: (guildId, payload) => client.guilds.cache.get(guildId)?.shard.send(payload),
    autoSkip: true,
    autoSkipOnResolveError: true,
    catchLifeCycleRejections: true,
    queueOptions: { queueStore: storage.queueStore, maxPreviousTracks: 20 },
    playerOptions: {
      defaultSearchPlatform: process.env.SEARCH_SOURCE || 'scsearch',
      requesterTransformer: user => ({ id: user?.id ?? null }),
      onDisconnect: { destroyPlayer: true },
      onEmptyQueue: {
        destroyAfterMs: 180_000,
        async autoPlayFunction(player, last) {
          if (!last?.info || !storage.getSettings(player.guildId).autoplay) return;
          try {
            const source = process.env.SEARCH_SOURCE || 'scsearch';
            const { tracks } = await player.search({ query: last.info.author, source });
            if (player.queue.current || player.queue.tracks.length || manager.getPlayer(player.guildId) !== player) return;
            const recent = new Set([last, ...player.queue.previous].map(track => track.info.identifier));
            const next = tracks.find(track => !recent.has(track.info.identifier) && !track.info.isStream);
            if (next) await player.queue.add(next);
          } catch {
            console.warn('Autoplay lookup failed', player.guildId);
          }
        },
      },
    },
  });
  return manager;
}
