import { Client, Events, GatewayIntentBits, REST, Routes } from 'discord.js';
import { commands, setupMusic } from './src/commands.js';
import { audioManager } from './src/music.js';
import { openStorage } from './src/storage.js';

const token = process.env.DISCORD_TOKEN;
const password = process.env.LAVALINK_PASSWORD;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !password) {
  console.error('Set DISCORD_TOKEN and LAVALINK_PASSWORD in .env or your host secrets.');
  process.exit(1);
}

let endpoint;
try {
  endpoint = new URL(process.env.LAVALINK_URL || 'http://127.0.0.1:2333');
  if (!['https:', 'http:'].includes(endpoint.protocol) || endpoint.pathname !== '/'
      || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error();
  if (guildId && !/^\d{17,20}$/.test(guildId)) throw new Error();
  if (!['scsearch', 'ytsearch', 'ytmsearch'].includes(process.env.SEARCH_SOURCE || 'scsearch')) throw new Error();
} catch {
  console.error('Check LAVALINK_URL, DISCORD_GUILD_ID and SEARCH_SOURCE in your configuration.');
  process.exit(1);
}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const storage = openStorage(process.env.SQLITE_PATH || 'data/music.sqlite');
const manager = audioManager(client, endpoint, storage);
setupMusic(manager, storage, client);

client.on(Events.Raw, packet => {
  manager.sendRawData(packet).catch(error => console.warn('Voice event failed:', error.name));
});
client.on(Events.Error, error => console.warn('Discord client error:', error.name));
manager.nodeManager.on('error', (node, error) => console.warn('Lavalink connection error:', node.id, error.code ?? error.name));
manager.nodeManager.on('connect', () => console.log('Lavalink ready'));

let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => process.exit(code || 1), 5000);
  try {
    await Promise.allSettled([...manager.players.values()].map(player => player.destroy('Bot shutdown')));
    await manager.nodeManager.disconnectAll(true, false).catch(() => {});
    await client.destroy();
    storage.close();
  } finally {
    clearTimeout(deadline);
    process.exit(code);
  }
}

client.once(Events.ClientReady, async ready => {
  try {
    await manager.init({ id: ready.user.id, username: ready.user.username });
    const route = guildId ? Routes.applicationGuildCommands(ready.user.id, guildId) : Routes.applicationCommands(ready.user.id);
    await new REST({ version: '10' }).setToken(token).put(route, { body: commands.map(command => command.toJSON()) });
    console.log(`Discord ready · signed in as ${ready.user.tag} · ${commands.length} commands registered`);
  } catch (error) {
    console.error('Startup failed:', error.code ?? error.name);
    await shutdown(1);
  }
});

process.once('SIGINT', () => { void shutdown(); });
process.once('SIGTERM', () => { void shutdown(); });
client.login(token).catch(async error => {
  console.error('Discord login failed:', error.code ?? error.name);
  await shutdown(1);
});
