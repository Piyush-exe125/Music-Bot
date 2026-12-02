import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { commands } from '../src/commands.js';
import { audioManager, serialByGuild, validateQuery, voteRequired } from '../src/music.js';
import { openStorage } from '../src/storage.js';

test('SQLite retains settings, queue order and owner-scoped playlists after reopen', () => {
  const directory = mkdtempSync(join(tmpdir(), 'music-sqlite-'));
  try {
    const path = join(directory, 'bot.sqlite');
    let storage = openStorage(path);
    const current = { info: { title: 'One' } };
    const next = { info: { title: 'Two' } };
    storage.updateSettings('guild', { dj_role: 'dj', autoplay: true });
    storage.updateSettings('guild', { volume: 45 });
    storage.queueStore.set('guild', storage.queueStore.stringify({ current, tracks: [next] }));
    storage.queueStore.delete('guild');
    storage.savePlaylist('owner', 'Mix', [current, next]);
    storage.close();

    storage = openStorage(path);
    assert.deepEqual(storage.savedTracks('guild'), [current, next]);
    assert.deepEqual(storage.savedTracks('other-guild'), []);
    assert.deepEqual(storage.readPlaylist('owner', 'Mix'), [current, next]);
    assert.deepEqual(storage.readPlaylist('other-user', 'Mix'), []);
    assert.equal(storage.getSettings('guild').dj_role, 'dj');
    assert.equal(storage.getSettings('guild').autoplay, 1);
    assert.equal(storage.getSettings('guild').volume, 45);
    storage.clearQueue('guild');
    assert.deepEqual(storage.savedTracks('guild'), []);
    storage.close();
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test('guild actions stay ordered after failure and independent across guilds', async () => {
  const run = serialByGuild();
  const release = Promise.withResolvers();
  const order = [];
  const failed = run('a', async () => {
    order.push('a1');
    await release.promise;
    throw Error('expected');
  });
  const handled = assert.rejects(failed, /expected/);
  const next = run('a', () => order.push('a2'));
  await run('b', () => order.push('b'));
  assert.deepEqual(order, ['a1', 'b']);
  release.resolve();
  await Promise.all([handled, next]);
  assert.deepEqual(order, ['a1', 'b', 'a2']);
});

test('source inputs and skip quorum are bounded', () => {
  assert.equal(validateQuery('  song name '), 'song name');
  assert.equal(validateQuery('https://youtu.be/track'), 'https://youtu.be/track');
  for (const input of ['file:///tmp/file', 'http://youtube.com/watch', 'https://youtube.com@127.0.0.1/', 'https://youtu.be:444/x']) {
    assert.throws(() => validateQuery(input));
  }
  assert.deepEqual([1, 2, 3, 4].map(voteRequired), [1, 2, 2, 3]);
});

test('slash schemas and SQLite queue adapter load with installed libraries', () => {
  const names = commands.map(command => command.toJSON().name);
  assert.equal(new Set(names).size, names.length);
  assert(names.includes('restore'));
  const storage = openStorage(':memory:');
  const saved = process.env.LAVALINK_PASSWORD;
  process.env.LAVALINK_PASSWORD = 'test-only';
  try {
    const manager = audioManager({}, new URL('http://127.0.0.1:2333'), storage);
    assert.equal(manager.options.queueOptions.queueStore, storage.queueStore);
  } finally {
    if (saved === undefined) delete process.env.LAVALINK_PASSWORD;
    else process.env.LAVALINK_PASSWORD = saved;
    storage.close();
  }
});
