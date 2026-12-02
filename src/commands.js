import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, InteractionContextType,
  MessageFlags, PermissionFlagsBits, SlashCommandBuilder, StringSelectMenuBuilder, escapeMarkdown,
} from 'discord.js';
import { MAX_IMPORT, MAX_QUEUE, MusicError, hasDjAccess, serialByGuild, validateQuery, voteRequired } from './music.js';

const slash = (name, description) => new SlashCommandBuilder().setName(name)
  .setDescription(description).setContexts(InteractionContextType.Guild);
const str = (name, description, required = true, max = 300) => option => option
  .setName(name).setDescription(description).setRequired(required).setMaxLength(max);
const int = (name, description, min, max) => option => option
  .setName(name).setDescription(description).setMinValue(min).setMaxValue(max).setRequired(true);
const sub = (name, description, configure = option => option) => option => configure(option.setName(name).setDescription(description));

export const commands = [
  slash('play', 'Play a track or add to queue').addStringOption(str('query', 'Song name or music link')),
  slash('search', 'Pick a track from search results').addStringOption(str('query', 'Song name or music link')),
  slash('playnext', 'Add a song to the front of the queue').addStringOption(str('query', 'Song name or music link')),
  slash('nowplaying', 'Show the active track and controls'),
  slash('pause', 'Pause or resume playback'),
  slash('skip', 'Skip as DJ or vote to skip'),
  slash('stop', 'Clear the queue and leave voice'),
  slash('volume', 'Set and save playback volume').addIntegerOption(int('level', 'Volume percent', 0, 100)),
  slash('seek', 'Jump to a position in the current track').addIntegerOption(int('seconds', 'Position from start', 0, 86400)),
  slash('loop', 'Set repeat mode').addStringOption(option => str('mode', 'Repeat mode')(option).addChoices(
    { name: 'Off', value: 'off' }, { name: 'Track', value: 'track' }, { name: 'Queue', value: 'queue' },
  )),
  slash('filter', 'Set an audio filter').addStringOption(option => str('mode', 'Audio effect')(option).addChoices(
    { name: 'Off', value: 'off' }, { name: 'Bass boost', value: 'bass' }, { name: 'Nightcore', value: 'nightcore' },
  )),
  slash('restore', 'Restore the previous saved queue in your voice channel'),
  slash('queue', 'View or edit the queue')
    .addSubcommand(sub('show', 'Show pending tracks and the current track'))
    .addSubcommand(sub('shuffle', 'Shuffle pending tracks'))
    .addSubcommand(sub('remove', 'Remove a pending track', option => option.addIntegerOption(int('position', 'Queue position', 1, MAX_QUEUE))))
    .addSubcommand(sub('move', 'Move a pending track', option => option
      .addIntegerOption(int('from', 'Current position', 1, MAX_QUEUE))
      .addIntegerOption(int('to', 'New position', 1, MAX_QUEUE)))),
  slash('playlist', 'Manage personal playlists')
    .addSubcommand(sub('list', 'List your saved playlists'))
    .addSubcommand(sub('save', 'Save the current track and queue', option => option.addStringOption(str('name', 'Playlist name', true, 40))))
    .addSubcommand(sub('play', 'Queue one of your playlists', option => option.addStringOption(str('name', 'Playlist name', true, 40))))
    .addSubcommand(sub('delete', 'Delete one of your playlists', option => option.addStringOption(str('name', 'Playlist name', true, 40)))),
  slash('settings', 'Configure music settings for this server')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub('dj', 'Set or clear the DJ role', option => option.addRoleOption(role =>
      role.setName('role').setDescription('Leave blank to clear the DJ role'))))
    .addSubcommand(sub('autoplay', 'Auto-queue tracks by the same artist', option => option.addBooleanOption(value =>
      value.setName('enabled').setDescription('Enable autoplay').setRequired(true)))),
];

const noMentions = { parse: [] };
const label = (track, max = 100) => escapeMarkdown(String(track?.info?.title ?? 'Unknown track').slice(0, max)).slice(0, max);
const fail = message => { throw new MusicError(message); };

function showCurrent(player) {
  const track = player?.queue.current;
  if (!track) return { content: 'Abhi koi track play nahi ho raha.' };
  const session = player.getData('panel');
  const embed = new EmbedBuilder().setTitle('🎧 Now Playing').setColor(0x7164F5)
    .setDescription(`**${label(track, 180)}**`)
    .addFields(
      { name: 'Artist', value: escapeMarkdown(String(track.info.author || 'Unknown').slice(0, 90)), inline: true },
      { name: 'Up next', value: String(player.queue.tracks.length), inline: true },
      { name: 'Volume', value: `${player.volume}%`, inline: true },
    );
  const components = session ? [new ActionRowBuilder().addComponents(
    ...[
      ['pause', 'Pause / Resume', ButtonStyle.Primary],
      ['skip', 'Skip', ButtonStyle.Secondary],
      ['queue', 'Queue', ButtonStyle.Secondary],
      ['stop', 'Stop', ButtonStyle.Danger],
    ].map(([id, name, style]) => new ButtonBuilder().setCustomId(`music:${id}:${session.id}`).setLabel(name).setStyle(style)),
  )] : [];
  return { embeds: [embed], components, allowedMentions: noMentions };
}

function showQueue(player) {
  const tracks = player?.queue.tracks ?? [];
  const lines = tracks.slice(0, 12).map((track, index) => `${index + 1}. ${label(track)}`);
  if (tracks.length > 12) lines.push(`… aur ${tracks.length - 12} tracks`);
  return [`**Now playing** · ${player?.queue.current ? label(player.queue.current) : 'Koi track nahi'}`,
    lines.length ? lines.join('\n') : 'Upcoming queue empty hai.'].join('\n');
}

function voiceContext(interaction, player) {
  const member = interaction.guild.members.cache.get(interaction.user.id);
  const channel = member?.voice.channel;
  if (channel?.type !== ChannelType.GuildVoice) fail('Pehle ek regular voice channel join karo.');
  if (player && player.voiceChannelId !== channel.id) fail('Bot ke voice channel mein join karo.');
  return { member, channel };
}

function requireDj(member, settings) {
  if (!hasDjAccess(member, settings)) fail('Is action ke liye Manage Server permission ya configured DJ role chahiye.');
}

export function setupMusic(manager, storage, client) {
  const serial = serialByGuild();
  const searches = new Map();
  let activeSearches = 0;

  async function lookup(query, requester) {
    if (activeSearches >= 8) fail('Music search busy hai. Thodi der baad try karo.');
    const node = manager.nodeManager.leastUsedNodes()[0];
    if (!node?.sessionId) fail('Audio server abhi ready nahi hai.');
    activeSearches++;
    try {
      const result = await node.search({ query: validateQuery(query) }, requester);
      if (result.loadType === "error") fail("Music source ne error diya. Doosra source ya track try karo.");
      if (!result.tracks.length) fail('Track nahi mila. Doosra naam ya supported link try karo.');
      return result;
    } finally {
      activeSearches--;
    }
  }

  async function queueTracks(interaction, tracks, originalChannel, { front = false, restore = false } = {}) {
    return serial(interaction.guildId, async () => {
      let player = manager.getPlayer(interaction.guildId);
      const { member, channel } = voiceContext(interaction, player);
      if (channel.id !== originalChannel) fail('Voice channel change hua. Command phir se use karo.');
      const settings = storage.getSettings(interaction.guildId);
      if (front || restore) requireDj(member, settings);
      if (restore && (player?.queue.current || player?.queue.tracks.length)) fail('Restore ke liye current queue empty honi chahiye.');
      const free = MAX_QUEUE - (player?.queue.tracks.length ?? 0);
      const selected = tracks.slice(0, free)
        .map(track => manager.utils.buildTrack(track, interaction.user));
      if (!selected.length) fail('Queue full hai ya saved playlist empty hai.');
      if (!player) {
        const perms = channel.permissionsFor(interaction.guild.members.me);
        if (!perms?.has(['Connect', 'Speak'])) fail('Bot ko voice channel mein Connect aur Speak permissions chahiye.');
        if (!manager.nodeManager.leastUsedNodes()[0]?.sessionId) fail('Audio server abhi ready nahi hai.');
        player = manager.createPlayer({
          guildId: interaction.guildId, voiceChannelId: channel.id, textChannelId: interaction.channelId,
          selfDeaf: true, volume: settings.volume,
        });
        try {
          await player.connect();
          const deadline = Date.now() + 12_000;
          while (!player.connected && manager.getPlayer(interaction.guildId) === player && Date.now() < deadline) await delay(200);
          if (!player.connected || manager.getPlayer(interaction.guildId) !== player) fail('Voice connection timeout. Phir try karo.');
          if (voiceContext(interaction, player).channel.id !== originalChannel) fail('Voice channel change hua.');
        } catch (error) {
          await player.destroy('Voice join failed').catch(() => {});
          throw error;
        }
      }
      await player.queue.add(selected, front ? 0 : undefined);
      if (!player.playing && !player.paused && !player.queue.current) {
        try { await player.play({ noReplace: true }); }
        catch (error) {
          await player.destroy('Playback startup failed').catch(() => {});
          throw error;
        }
      }
      return `✅ **${selected.length}** track${selected.length === 1 ? '' : 's'} queued · ${label(selected[0])}`;
    });
  }

  async function control(interaction, action, panelId) {
    return serial(interaction.guildId, async () => {
      const player = manager.getPlayer(interaction.guildId);
      const { member, channel } = voiceContext(interaction, player);
      if (!player) fail('Is server mein music session active nahi hai.');
      const panel = player.getData('panel');
      if (panelId && panel?.id !== panelId) fail('Ye purana music panel hai. /nowplaying use karo.');
      if (action === 'queue' && (panelId || interaction.options.getSubcommand() === 'show')) return showQueue(player);
      const settings = storage.getSettings(interaction.guildId);
      if (action === 'skip') {
        if (!player.queue.current || !panel) fail('Koi active track nahi hai.');
        if (panel.skipping) fail('Skip already in progress hai.');
        if (!hasDjAccess(member, settings)) {
          panel.votes.add(member.id);
          const eligible = channel.members.filter(listener => !listener.user.bot);
          const count = [...panel.votes].filter(id => eligible.has(id)).length;
          const needed = voteRequired(eligible.size);
          if (count < needed) return `🗳️ Skip votes **${count}/${needed}**`;
        }
        panel.skipping = true;
        try { await player.skip(0, false); } catch (error) { panel.skipping = false; throw error; }
        return '⏭️ Track skipped.';
      }
      requireDj(member, settings);
      switch (action) {
        case 'pause':
          if (!player.queue.current) fail('Koi active track nahi hai.');
          if (player.paused) { await player.resume(); return '▶️ Resumed.'; }
          await player.pause();
          return '⏸️ Paused.';
        case 'stop':
          try { await player.destroy('Stopped by DJ'); }
          finally { storage.clearQueue(interaction.guildId); }
          return '⏹️ Queue clear. Bot voice se disconnect ho gaya.';
        case 'volume': {
          const volume = interaction.options.getInteger('level', true);
          await player.setVolume(volume);
          storage.updateSettings(interaction.guildId, { volume });
          return `🔊 Volume **${volume}%**`;
        }
        case 'seek': {
          const seconds = interaction.options.getInteger('seconds', true);
          const track = player.queue.current?.info;
          if (!track?.isSeekable || seconds * 1000 >= track.duration) fail('Is position par seek nahi kar sakte.');
          await player.seek(seconds * 1000);
          return `Jumped to **${seconds}s**.`;
        }
        case 'loop': {
          const mode = interaction.options.getString('mode', true);
          await player.setRepeatMode(mode);
          return `🔁 Loop **${mode}**`;
        }
        case 'filter': {
          const mode = interaction.options.getString('mode', true);
          await player.filterManager.resetFilters();
          if (mode === 'bass') await player.filterManager.setEQPreset('BassboostMedium');
          if (mode === 'nightcore') await player.filterManager.toggleNightcore();
          return `🎚️ Filter **${mode}**`;
        }
        case 'queue': {
          const edit = interaction.options.getSubcommand();
          const max = player.queue.tracks.length;
          if (!max) fail('Upcoming queue empty hai.');
          if (edit === 'shuffle') {
            await player.queue.shuffle();
            return '🔀 Queue shuffled.';
          }
          const from = interaction.options.getInteger(edit === 'move' ? 'from' : 'position', true);
          const to = interaction.options.getInteger('to');
          if (from > max || (to && to > max)) fail('Position queue ke bahar hai.');
          const track = player.queue.tracks[from - 1];
          if (edit === 'move') {
            const reordered = [...player.queue.tracks];
            reordered.splice(from - 1, 1);
            reordered.splice(to - 1, 0, track);
            await player.queue.splice(0, max, reordered);
            return `Moved **${label(track)}** to **${to}**.`;
          }
          await player.queue.splice(from - 1, 1);
          return `Removed **${label(track)}**.`;
        }
      }
    });
  }

  async function handle(interaction, routes) {
    const command = interaction.commandName;
    const guild = interaction.guildId;
    const player = manager.getPlayer(guild);
    if (routes[0] === 'music') return control(interaction, routes[1], routes[2]);
    if (routes[0] === 'pick') {
      const selected = searches.get(routes[1]);
      if (selected?.owner !== interaction.user.id || selected.guild !== guild || selected.expires < Date.now()) fail('Search expire ho gayi. /search dobara use karo.');
      const track = selected.tracks[Number(interaction.values[0])];
      if (!track) fail('Track unavailable.');
      searches.delete(routes[1]);
      return queueTracks(interaction, [track], selected.channel);
    }
    if (command === 'nowplaying') return showCurrent(player);
    if (command === 'queue' && interaction.options.getSubcommand() === 'show') return showQueue(player);
    if (command === 'settings') {
      if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) fail('Manage Server permission chahiye.');
      if (interaction.options.getSubcommand() === 'dj') {
        const role = interaction.options.getRole('role');
        if (role?.id === guild) fail('DJ role ke liye @everyone ke alawa role choose karo.');
        storage.updateSettings(guild, { dj_role: role?.id ?? null });
        return role ? `DJ role set to **${escapeMarkdown(role.name)}**.` : 'DJ role cleared.';
      }
      const autoplay = interaction.options.getBoolean('enabled', true);
      storage.updateSettings(guild, { autoplay });
      return `Autoplay **${autoplay ? 'on' : 'off'}**.`;
    }
    if (command === 'playlist') {
      const action = interaction.options.getSubcommand();
      const owner = interaction.user.id;
      if (action === 'list') return storage.listPlaylists(owner).map(name => `• ${escapeMarkdown(name)}`).join('\n') || 'Tumhari koi saved playlist nahi hai.';
      const name = interaction.options.getString('name', true).trim();
      if (!name) fail('Playlist ka naam enter karo.');
      if (action === 'delete') return storage.deletePlaylist(owner, name) ? 'Playlist deleted.' : 'Playlist nahi mili.';
      const { channel } = voiceContext(interaction, player);
      if (action === 'play') return queueTracks(interaction, storage.readPlaylist(owner, name), channel.id);
      const tracks = [player?.queue.current, ...(player?.queue.tracks ?? [])].filter(Boolean).slice(0, MAX_QUEUE);
      if (!tracks.length) fail('Save karne ke liye queue empty hai.');
      if (!storage.savePlaylist(owner, name, tracks)) fail('Maximum 20 playlists save kar sakte ho.');
      return `Saved **${escapeMarkdown(name)}** · ${tracks.length} tracks.`;
    }
    if (command === 'restore') {
      const { channel, member } = voiceContext(interaction, player);
      requireDj(member, storage.getSettings(guild));
      return queueTracks(interaction, storage.savedTracks(guild), channel.id, { restore: true });
    }
    if (['play', 'playnext', 'search'].includes(command)) {
      const { member, channel } = voiceContext(interaction, player);
      if (command === 'playnext') requireDj(member, storage.getSettings(guild));
      const result = await lookup(interaction.options.getString('query', true), interaction.user);
      if (command === 'search') {
        const id = randomUUID();
        const tracks = result.tracks.slice(0, 5);
        if (searches.size >= 500) searches.delete(searches.keys().next().value);
        searches.set(id, { tracks, guild, owner: interaction.user.id, channel: channel.id, expires: Date.now() + 60_000 });
        return {
          content: 'Track choose karo. Menu 60 seconds ke liye valid hai.',
          components: [new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`pick:${id}`).setPlaceholder('Choose a track').addOptions(tracks.map((track, index) => ({
              label: String(track.info.title || 'Unknown track').slice(0, 100),
              description: String(track.info.author || 'Unknown artist').slice(0, 100),
              value: String(index),
            }))))],
        };
      }
      const playlist = String(result.loadType).toLowerCase() === 'playlist';
      const tracks = result.tracks.slice(0, playlist ? MAX_IMPORT : 1);
      return queueTracks(interaction, tracks, channel.id, { front: command === 'playnext' });
    }
    return control(interaction, command);
  }

  client.on('interactionCreate', async interaction => {
    if (!interaction.inCachedGuild()) return;
    const routes = interaction.customId?.split(':') ?? [];
    if (!interaction.isChatInputCommand() && !(interaction.isButton() && routes[0] === 'music')
        && !(interaction.isStringSelectMenu() && routes[0] === 'pick')) return;
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const reply = await handle(interaction, routes);
      await interaction.editReply({ ...(typeof reply === 'string' ? { content: reply } : reply), allowedMentions: noMentions });
    } catch (error) {
      if (!(error instanceof MusicError)) console.error('Music action failed:', error.name, interaction.commandName ?? routes[1], interaction.guildId);
      if (interaction.deferred) await interaction.editReply({
        content: error instanceof MusicError ? error.message : 'Music action fail hua. Thodi der baad try karo.',
        allowedMentions: noMentions,
      }).catch(() => {});
    }
  });

  manager.on('trackStart', (player) => {
    if (manager.getPlayer(player.guildId) !== player) return;
    const old = player.getData('panel');
    const panel = { id: randomUUID(), votes: new Set(), skipping: false };
    player.setData('panel', panel);
    old?.message?.edit({ components: [] }).catch(() => {});
    const channel = client.channels.cache.get(player.textChannelId);
    channel?.send?.(showCurrent(player)).then(message => {
      if (player.getData('panel') === panel) panel.message = message;
      else return message.edit({ components: [] });
    }).catch(() => {});
  });
  function retirePanel(player) {
    const panel = player.getData('panel');
    player.setData('panel', undefined);
    panel?.message?.edit({ components: [] }).catch(() => {});
  }
  manager.on('queueEnd', retirePanel);
  manager.on('playerDestroy', retirePanel);
  for (const name of ['trackError', 'trackStuck']) {
    manager.on(name, player => console.warn(name, player.guildId));
  }
}
