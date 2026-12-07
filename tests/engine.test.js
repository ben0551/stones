/* Stones — engine + AI tests. Run: node tests/engine.test.js */
'use strict';

const assert = require('assert');
const Engine = require('../engine.js');
const AI = require('../ai.js');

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

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeState(rows, current) {
  return {
    ver: Engine.VER,
    rows: rows.slice(),
    current: current === undefined ? 0 : current,
    phase: 'play',
    winner: null,
    difficulty: 'hard',
    mode: 'ai',
    moveCount: 0,
    lastMove: null,
    startedAt: 1,
    log: []
  };
}

function closedForm(rows) {
  const nz = rows.filter(n => n > 0);
  if (nz.length === 0) return -1;
  if (nz.every(n => n === 1)) return nz.length % 2 === 1 ? 1 : -1;
  let x = 0;
  for (const n of nz) x ^= n;
  return x === 0 ? -1 : 1;
}

/* ------------------------------------------------------------- board gen */

test('board generation respects row and stone bounds', () => {
  const rng = mulberry32(1);
  for (let i = 0; i < 2000; i++) {
    const rows = Engine.generateBoard(rng);
    assert.ok(rows.length >= 3 && rows.length <= 5, 'row count');
    for (const n of rows) {
      assert.ok(n >= 2 && n <= 9, 'row length');
    }
  }
});

test('generated layouts avoid repeats inside the taken set', () => {
  const rng = mulberry32(7);
  const taken = [];
  for (let i = 0; i < 500; i++) {
    const state = Engine.createGame({ rng, taken: taken.slice() });
    const sig = Engine.boardSignature(state.rows);
    assert.strictEqual(taken.indexOf(sig), -1, 'duplicate generated layout');
    taken.push(sig);
  }
});

test('createGame with taken rejects known layouts', () => {
  const rng = mulberry32(11);
  const first = Engine.generateBoard(rng);
  const state = Engine.createGame({ rng, taken: [Engine.boardSignature(first)] });
  assert.notStrictEqual(Engine.boardSignature(state.rows), Engine.boardSignature(first));
});

/* ---------------------------------------------------------------- moves */

test('clicking a stone removes it and everything to its right', () => {
  const state = makeState([5]);
  const next = Engine.applyMove(state, 0, 2);
  assert.deepStrictEqual(next.rows, [2]);
  assert.strictEqual(next.moveCount, 1);
  assert.strictEqual(next.current, 1);
  assert.deepStrictEqual(state.rows, [5], 'input is not mutated');
});

test('only the selected row changes', () => {
  const state = makeState([3, 4, 2]);
  const next = Engine.applyMove(state, 1, 1);
  assert.deepStrictEqual(next.rows, [3, 1, 2]);
  assert.strictEqual(next.current, 1);
});

test('taking the final stone wins immediately', () => {
  const state = makeState([1]);
  const next = Engine.applyMove(state, 0, 0);
  assert.strictEqual(next.phase, 'over');
  assert.strictEqual(next.winner, 0, 'the player who took it wins');
  assert.strictEqual(next.current, 0);
});

test('a move that empties one row but leaves stones does not end the game', () => {
  const state = makeState([2, 3]);
  const next = Engine.applyMove(state, 0, 0);
  assert.strictEqual(next.phase, 'play');
  assert.deepStrictEqual(next.rows, [0, 3]);
});

test('illegal moves are rejected without mutating state', () => {
  const state = makeState([3, 2]);
  for (const [r, i] of [[-1, 0], [2, 0], [0, -1], [0, 3], [0, 1.5], [NaN, 0]]) {
    const next = Engine.applyMove(state, r, i);
    assert.strictEqual(next, state, 'illegal move should return the same state');
  }
});

test('legal move counts match the stones', () => {
  assert.strictEqual(Engine.legalMoves(makeState([2, 3, 4])).length, 9);
  assert.strictEqual(Engine.legalMoves(makeState([9])).length, 9);
  assert.strictEqual(Engine.legalMoves(makeState([0, 0, 0])).length, 0);
});

/* ------------------------------------------------------------- serializer */

test('serialize/deserialize preserves the playable state', () => {
  const state = makeState([4, 2, 7]);
  const next = Engine.applyMove(state, 0, 1);
  const back = Engine.deserialize(Engine.serialize(next));
  assert.deepStrictEqual(back.rows, next.rows);
  assert.strictEqual(back.current, next.current);
  assert.strictEqual(back.phase, next.phase);
  assert.strictEqual(back.winner, next.winner);
  assert.strictEqual(back.moveCount, next.moveCount);
  assert.strictEqual(Engine.totalStones(back.rows), Engine.totalStones(next.rows));
});

test('deserialize rejects malformed state', () => {
  assert.throws(() => Engine.deserialize({ ver: 1, rows: [1, 2], phase: 'play', current: 0, moveCount: 0 }));
  assert.throws(() => Engine.deserialize({ ver: 9, rows: [2, 2, 2], phase: 'play', current: 0, moveCount: 0 }));
  assert.throws(() => Engine.deserialize(null));
});

/* ------------------------------------------------------------ normal Nim */

test('normal solver matches the closed form on random positions', () => {
  const rng = mulberry32(99);
  for (let i = 0; i < 3000; i++) {
    const n = 3 + Math.floor(rng() * 3);
    const rows = Array.from({ length: n }, () => Math.floor(rng() * 10));
    assert.strictEqual(Engine.solverValue(rows), closedForm(rows), 'position ' + rows);
  }
});

test('known normal positions', () => {
  assert.strictEqual(Engine.solverValue([1]), 1);
  assert.strictEqual(Engine.solverValue([2]), 1);
  assert.strictEqual(Engine.solverValue([3]), 1);
  assert.strictEqual(Engine.solverValue([1, 1]), -1);
  assert.strictEqual(Engine.solverValue([1, 1, 1]), 1);
  assert.strictEqual(Engine.solverValue([2, 1]), 1);
  assert.strictEqual(Engine.solverValue([2, 2]), -1);
  assert.strictEqual(Engine.solverValue([2, 2, 2]), 1);
});

test('best move from a single heap of two takes the whole heap', () => {
  const best = Engine.bestMove(makeState([2]));
  assert.strictEqual(best.row, 0);
  assert.strictEqual(best.index, 0);
  assert.strictEqual(best.winning, true);
});

test('best move from two plus one leaves one in the two-heap', () => {
  const best = Engine.bestMove(makeState([2, 1]));
  assert.strictEqual(best.row, 0);
  assert.strictEqual(best.index, 1);
  assert.strictEqual(best.winning, true);
});

test('isNormalPosition matches the solver', () => {
  const rng = mulberry32(123);
  for (let i = 0; i < 1000; i++) {
    const rows = Array.from({ length: 3 + Math.floor(rng() * 3) }, () => Math.floor(rng() * 10));
    assert.strictEqual(Engine.isNormalPosition(rows), Engine.solverValue(rows) === -1);
  }
});

/* ------------------------------------------------------------------ AI */

test('Easy always returns a legal move', () => {
  const rng = mulberry32(5);
  for (let i = 0; i < 500; i++) {
    const state = Engine.createGame({ difficulty: 'easy', rng });
    const move = AI.choose(state, 'easy', rng);
    assert.ok(move, 'move exists');
    assert.ok(Engine.isLegalMove(state, move.row, move.index));
  }
});

test('Master always takes a winning move from a winning position', () => {
  const rng = mulberry32(2024);
  let checked = 0;
  for (let i = 0; i < 3000; i++) {
    const n = 3 + Math.floor(rng() * 3);
    const rows = Array.from({ length: n }, () => 1 + Math.floor(rng() * 9));
    if (Engine.solverValue(rows) !== 1) continue;
    const state = makeState(rows);
    const move = AI.choose(state, 'master', rng);
    assert.ok(move, 'move exists');
    assert.ok(Engine.isLegalMove(state, move.row, move.index));
    const child = Engine.applyMove(state, move.row, move.index);
    assert.strictEqual(Engine.solverValue(child.rows), -1, 'Master must leave a losing position');
    checked++;
  }
  assert.ok(checked > 1000, 'enough winning positions checked: ' + checked);
});

test('Master never picks a move when none is needed (legal on losing positions)', () => {
  const rng = mulberry32(77);
  for (let i = 0; i < 500; i++) {
    const n = 3 + Math.floor(rng() * 3);
    const rows = Array.from({ length: n }, () => Math.floor(rng() * 10));
    if (Engine.solverValue(rows) !== -1) continue;
    const move = AI.choose(makeState(rows), 'master', rng);
    assert.ok(Engine.isLegalMove(makeState(rows), move.row, move.index));
  }
});

test('difficulty selection matches the specified mix', () => {
  const state = makeState([5, 6, 7]);
  const ranked = Engine.rankedMoves(state);
  assert.ok(ranked.length >= 3);

  function indexOfMove(move) {
    for (let i = 0; i < ranked.length; i++) {
      if (ranked[i].row === move.row && ranked[i].index === move.index) return i;
    }
    return -1;
  }

  const N = 2000;
  const hardCounts = [0, 0, 0];
  const hardRng = mulberry32(31);
  for (let i = 0; i < N; i++) {
    const m = AI.choose(state, 'hard', hardRng);
    const idx = indexOfMove(m);
    assert.ok(idx >= 0, 'Hard returned a ranked move');
    hardCounts[idx]++;
  }
  assert.ok(Math.abs(hardCounts[0] / N - 0.70) < 0.04, 'Hard best share: ' + hardCounts[0] / N);
  assert.ok(Math.abs(1 - hardCounts[0] / N - 0.30) < 0.04, 'Hard mistake share: ' + (1 - hardCounts[0] / N));

  const mediumCounts = [0, 0, 0];
  const mediumRng = mulberry32(32);
  for (let i = 0; i < N; i++) {
    const m = AI.choose(state, 'medium', mediumRng);
    mediumCounts[indexOfMove(m)]++;
  }
  assert.ok(Math.abs(mediumCounts[0] / N - 0.30) < 0.05, 'Medium best share: ' + mediumCounts[0] / N);

  const easyCounts = [0, 0, 0];
  const easyRng = mulberry32(33);
  for (let i = 0; i < N; i++) {
    const m = AI.choose(state, 'easy', easyRng);
    easyCounts[indexOfMove(m)]++;
  }
  // Easy should be close to uniform, not the best move.
  assert.ok(easyCounts[0] / N < 0.15, 'Easy should not favour the best move: ' + easyCounts[0] / N);
});

test('AI games terminate and alternate turns', () => {
  const rng = mulberry32(8);
  for (const level of ['easy', 'medium', 'hard', 'master']) {
    for (let i = 0; i < 100; i++) {
      let state = Engine.createGame({ difficulty: level, rng });
      let guard = 0;
      while (state.phase === 'play' && guard++ < 500) {
        const before = state.current;
        const move = AI.choose(state, level, rng);
        assert.ok(Engine.isLegalMove(state, move.row, move.index));
        state = Engine.applyMove(state, move.row, move.index);
        if (state.phase === 'play') {
          assert.strictEqual(state.current, 1 - before);
        }
      }
      assert.strictEqual(state.phase, 'over');
      assert.ok(state.winner === 0 || state.winner === 1);
    }
  }
});

test('AI cannot make a move after the game is over', () => {
  const state = Engine.applyMove(makeState([1]), 0, 0);
  assert.strictEqual(state.phase, 'over');
  assert.strictEqual(AI.choose(state, 'master', Math.random), null);
});

test('Hard AI always returns a legal move on a one-move position', () => {
  for (const level of ['easy', 'medium', 'hard', 'master']) {
    const state = makeState([1]);
    for (let i = 0; i < 200; i++) {
      const move = AI.choose(state, level, mulberry32(i));
      assert.ok(move, level + ' returned a move');
      assert.ok(Engine.isLegalMove(state, move.row, move.index));
    }
  }
});

/* --------------------------------------------------------------------- */

if (failures.length) {
  console.error('FAILURES:');
  for (const f of failures) console.error('\n- ' + f.name + '\n  ' + (f.err && f.err.stack || f.err));
  process.exit(1);
}
console.log('engine tests: ' + passed + ' passed');