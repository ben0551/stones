/* Stones — save/achievement tests. Run: node tests/achievements.test.js */
'use strict';

const assert = require('assert');
const Stats = require('../stats.js');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push({ name, err });
  }
}

function freshSave() {
  return Stats.defaultSave();
}

function play(save, result, opts) {
  opts = opts || {};
  return Stats.recordGame(save, Object.assign({
    result: result,
    durationMs: 10000,
    mode: 'ai',
    difficulty: 'easy',
    moveCount: 3
  }, opts));
}

function ids(record) {
  return record.fresh.map((a) => a.id);
}

/* --------------------------------------------------------------- recording */

test('records a win, its difficulty split and a one-game win streak', () => {
  const save = freshSave();
  const recorded = play(save, 'win', { durationMs: 1234 });
  assert.strictEqual(save.gamesPlayed, 1);
  assert.strictEqual(save.wins, 1);
  assert.strictEqual(save.losses, 0);
  assert.strictEqual(save.currentWinStreak, 1);
  assert.strictEqual(save.longestWinStreak, 1);
  assert.strictEqual(save.currentLossStreak, 0);
  assert.strictEqual(save.longestLossStreak, 0);
  assert.strictEqual(save.difficultyStats.easy.wins, 1);
  assert.strictEqual(save.difficultyStats.easy.losses, 0);
  assert.strictEqual(recorded.fresh.length > 0, true, 'first win should unlock at least one achievement');
});

test('a loss resets the win streak and starts the loss streak', () => {
  const save = freshSave();
  play(save, 'win');
  play(save, 'win');
  play(save, 'loss', { durationMs: 20000 });
  assert.strictEqual(save.wins, 2);
  assert.strictEqual(save.losses, 1);
  assert.strictEqual(save.currentWinStreak, 0);
  assert.strictEqual(save.longestWinStreak, 2);
  assert.strictEqual(save.currentLossStreak, 1);
  assert.strictEqual(save.longestLossStreak, 1);
  assert.strictEqual(save.difficultyStats.easy.losses, 1);
});

test('keeps the longest loss streak after the streak breaks', () => {
  const save = freshSave();
  for (let i = 0; i < 4; i++) play(save, 'loss', { durationMs: 20000 });
  play(save, 'win');
  play(save, 'loss');
  assert.strictEqual(save.longestLossStreak, 4);
  assert.strictEqual(save.currentLossStreak, 1);
  assert.strictEqual(save.currentWinStreak, 0);
});

test('online games count separately and do not touch difficulty splits', () => {
  const save = freshSave();
  play(save, 'win', { mode: 'online', difficulty: 'online' });
  play(save, 'loss', { mode: 'online', difficulty: 'online' });
  assert.strictEqual(save.multiplayer.games, 2);
  assert.strictEqual(save.multiplayer.wins, 1);
  assert.strictEqual(save.multiplayer.losses, 1);
  assert.strictEqual(save.difficultyStats.easy.wins, 0);
  assert.strictEqual(save.difficultyStats.easy.losses, 0);
});

/* ------------------------------------------------------------------ Flash */

test('The Flash unlocks on a win in just under five seconds', () => {
  const save = freshSave();
  const recorded = play(save, 'win', { durationMs: 4999 });
  assert.ok(ids(recorded).indexOf('flash') !== -1, 'The Flash should unlock');
});

test('The Flash does not unlock at exactly five seconds', () => {
  const save = freshSave();
  const recorded = play(save, 'win', { durationMs: 5000 });
  assert.ok(ids(recorded).indexOf('flash') === -1, 'five seconds is not under five seconds');
});

test('Reverse Flash unlocks on a loss in just under five seconds', () => {
  const save = freshSave();
  const recorded = play(save, 'loss', { durationMs: 4999 });
  assert.ok(ids(recorded).indexOf('reverse-flash') !== -1, 'Reverse Flash should unlock');
});

test('Reverse Flash does not unlock at exactly five seconds', () => {
  const save = freshSave();
  const recorded = play(save, 'loss', { durationMs: 5000 });
  assert.ok(ids(recorded).indexOf('reverse-flash') === -1, 'five seconds is not under five seconds');
});

test('The Flash requires a win and Reverse Flash requires a loss', () => {
  const winSave = freshSave();
  assert.ok(ids(play(winSave, 'win', { durationMs: 100 })).indexOf('flash') !== -1);
  assert.ok(ids(play(winSave, 'win', { durationMs: 100 })).indexOf('reverse-flash') === -1);
  const lossSave = freshSave();
  assert.ok(ids(play(lossSave, 'loss', { durationMs: 100 })).indexOf('reverse-flash') !== -1);
  assert.ok(ids(play(lossSave, 'loss', { durationMs: 100 })).indexOf('flash') === -1);
});

/* ------------------------------------------------------------ losing runs */

test('losing three, five and ten in a row unlocks the streak chain', () => {
  const save = freshSave();
  const seen = {};
  for (let i = 0; i < 10; i++) {
    const recorded = play(save, 'loss', { durationMs: 20000 });
    ids(recorded).forEach((id) => { seen[id] = i + 1; });
    if (i === 2) assert.ok(ids(recorded).indexOf('stumble') !== -1, 'Stumble on the third straight loss');
    if (i === 4) assert.ok(ids(recorded).indexOf('spiral') !== -1, 'Spiral on the fifth straight loss');
    if (i === 9) assert.ok(ids(recorded).indexOf('black-hole') !== -1, 'Black hole on the tenth straight loss');
  }
  assert.ok(seen.stumble <= 3 && seen.spiral <= 5 && seen['black-hole'] <= 10);
});

test('a win breaks the loss streak and climbs back after four', () => {
  const save = freshSave();
  for (let i = 0; i < 4; i++) play(save, 'loss', { durationMs: 20000 });
  assert.ok(ids(play(save, 'win', { durationMs: 10000 })).indexOf('climb') !== -1, 'Climb back after four losses');
  assert.strictEqual(save.currentLossStreak, 0);
});

test('a win after fewer than four losses does not climb back', () => {
  const save = freshSave();
  play(save, 'loss');
  play(save, 'loss');
  const recorded = play(save, 'win', { durationMs: 10000 });
  assert.ok(ids(recorded).indexOf('climb') === -1);
});

test('losing after five wins in a row unlocks Blow it', () => {
  const save = freshSave();
  for (let i = 0; i < 5; i++) play(save, 'win', { durationMs: 10000 });
  const recorded = play(save, 'loss', { durationMs: 20000 });
  assert.ok(ids(recorded).indexOf('blow-it') !== -1, 'Blow it after five straight wins');
});

test('Blow it does not unlock before five wins in a row', () => {
  const save = freshSave();
  for (let i = 0; i < 4; i++) play(save, 'win', { durationMs: 10000 });
  const recorded = play(save, 'loss', { durationMs: 20000 });
  assert.ok(ids(recorded).indexOf('blow-it') === -1);
});

/* ------------------------------------------------------------ volume/depth */

test('ten wins on each of Hard and Medium unlock their achievements', () => {
  const save = freshSave();
  for (let i = 0; i < 10; i++) play(save, 'win', { difficulty: 'hard' });
  assert.ok(Object.keys(save.achievements).indexOf('hard-core') !== -1);
  for (let i = 0; i < 10; i++) play(save, 'win', { difficulty: 'medium' });
  assert.ok(Object.keys(save.achievements).indexOf('steady-hand') !== -1);
});

test('winning on Master unlocks Master\'s mind and Full house', () => {
  const save = freshSave();
  play(save, 'win', { difficulty: 'easy' });
  play(save, 'win', { difficulty: 'medium' });
  play(save, 'win', { difficulty: 'hard' });
  play(save, 'win', { difficulty: 'master' });
  const ids_ = Object.keys(save.achievements);
  assert.ok(ids_.indexOf('master-mind') !== -1);
  assert.ok(ids_.indexOf('full-house') !== -1);
  assert.ok(ids_.indexOf('all-difficulties') !== -1);
});

test('ten online games unlock Regular visitor', () => {
  const save = freshSave();
  for (let i = 0; i < 10; i++) play(save, 'win', { mode: 'online', difficulty: 'online' });
  assert.ok(Object.keys(save.achievements).indexOf('online-regular') !== -1);
});

test('fifty games unlock Regular', () => {
  const save = freshSave();
  for (let i = 0; i < 49; i++) play(save, 'loss', { durationMs: 20000 });
  assert.ok(Object.keys(save.achievements).indexOf('regular') === -1);
  play(save, 'win', { durationMs: 10000 });
  assert.ok(Object.keys(save.achievements).indexOf('regular') !== -1);
});

test('achievements are recorded once and never re-fire', () => {
  const save = freshSave();
  const first = ids(play(save, 'win', { durationMs: 100 }));
  assert.ok(first.indexOf('first-win') !== -1);
  const second = ids(play(save, 'win', { durationMs: 100 }));
  assert.ok(second.indexOf('first-win') === -1, 'an already-unlocked achievement should not re-fire');
  assert.strictEqual(Object.keys(save.achievements).filter((id) => id === 'first-win').length, 1);
});

test('a corrupt or old save still records with the new streak fields defaulted', () => {
  const save = { wins: 0, losses: 0, gamesPlayed: 0 };
  const recorded = play(save, 'loss', { durationMs: 20000 });
  assert.strictEqual(save.currentLossStreak, 1);
  assert.strictEqual(save.longestLossStreak, 1);
  assert.ok(Array.isArray(save.recentGames) && save.recentGames.length === 1);
  assert.ok(Array.isArray(recorded.fresh));
});

/* ------------------------------------------------------------------ count */

test('the achievement list is unique and every entry has a name, description and icon', () => {
  const seen = {};
  for (const a of Stats.ACHIEVEMENTS) {
    assert.ok(a.id && a.name && a.desc && a.icon, 'complete achievement: ' + JSON.stringify(a));
    assert.ok(!seen[a.id], 'duplicate id: ' + a.id);
    seen[a.id] = true;
    assert.strictEqual(typeof a.test, 'function');
  }
  assert.ok(Object.keys(seen).length >= 25, 'expected a good spread, got ' + Object.keys(seen).length);
});

/* --------------------------------------------------------------------- */

if (failures.length) {
  console.error('FAILURES:');
  for (const f of failures) console.error('\n- ' + f.name + '\n  ' + (f.err && f.err.stack || f.err));
  process.exit(1);
}
console.log('achievement tests: ' + passed + ' passed');