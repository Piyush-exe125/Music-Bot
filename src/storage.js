import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openStorage(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS guild_settings (
      guild TEXT PRIMARY KEY, dj_role TEXT, volume INTEGER NOT NULL DEFAULT 70,
      autoplay INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS playback_queue (guild TEXT PRIMARY KEY, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS playlists (
      owner TEXT NOT NULL, name TEXT NOT NULL, tracks TEXT NOT NULL,
      PRIMARY KEY (owner, name)
    );
  `);
  const settings = db.prepare('SELECT dj_role, volume, autoplay FROM guild_settings WHERE guild = ?');
  const setSettings = db.prepare(`
    INSERT INTO guild_settings VALUES (?, ?, ?, ?)
    ON CONFLICT(guild) DO UPDATE SET dj_role=excluded.dj_role, volume=excluded.volume, autoplay=excluded.autoplay
  `);
  const queue = db.prepare('SELECT state FROM playback_queue WHERE guild = ?');
  const setQueue = db.prepare('INSERT OR REPLACE INTO playback_queue VALUES (?, ?)');
  const clearQueue = db.prepare('DELETE FROM playback_queue WHERE guild = ?');
  const lists = db.prepare('SELECT name FROM playlists WHERE owner = ? ORDER BY name');
  const playlist = db.prepare('SELECT tracks FROM playlists WHERE owner = ? AND name = ?');
  const setPlaylist = db.prepare('INSERT OR REPLACE INTO playlists VALUES (?, ?, ?)');
  const deletePlaylist = db.prepare('DELETE FROM playlists WHERE owner = ? AND name = ?');

  function getSettings(guild) {
    return settings.get(guild) ?? { dj_role: null, volume: 70, autoplay: 0 };
  }

  // lavalink-client validates the adapter methods on its class prototype.
  class QueueSnapshots {
    get() { return undefined; } // The /restore command opts into replaying a snapshot.
    parse(value) { return value ? JSON.parse(value) : {}; }
    stringify(value) { return JSON.stringify(value); }
    set(guild, value) { setQueue.run(guild, value); }
    delete() { /* Retain snapshots after involuntary disconnects. */ }
  }

  return {
    close: () => db.close(),
    getSettings,
    updateSettings(guild, changes) {
      const next = { ...getSettings(guild), ...changes };
      setSettings.run(guild, next.dj_role, next.volume, Number(next.autoplay));
      return next;
    },
    savedTracks(guild) {
      const row = queue.get(guild);
      if (!row) return [];
      const state = JSON.parse(row.state);
      return [state.current, ...state.tracks].filter(Boolean);
    },
    clearQueue: guild => clearQueue.run(guild),
    queueStore: new QueueSnapshots(),
    listPlaylists: owner => lists.all(owner).map(item => item.name),
    readPlaylist: (owner, name) => JSON.parse(playlist.get(owner, name)?.tracks ?? '[]'),
    savePlaylist(owner, name, tracks) {
      if (!playlist.get(owner, name) && lists.all(owner).length >= 20) return false;
      setPlaylist.run(owner, name, JSON.stringify(tracks));
      return true;
    },
    deletePlaylist: (owner, name) => deletePlaylist.run(owner, name).changes > 0,
  };
}
