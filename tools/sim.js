/* Stones — headless balance sim.
 *
 * Plays full matches with a fixed AI seat and either a random or an optimal
 * human seat. Prints human win rates so the difficulty ladder is measured,
 * not assumed.
 *
 *   node tools/sim.js [--games 300] [--seed 7]
 */
'use strict';

const Engine = require('../engine.js');
const AI = require('../ai.js');

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseArgs(argv) {
  const out = { games: 300, seed: 7 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--games') out.games = Number(argv[++i]) || 300;
    if (argv[i] === '--seed') out.seed = Number(argv[++i]) || 7;
  }
  return out;
}

function play(aiLevel, humanPolicy, rng) {
  let state = Engine.createGame({ difficulty: aiLevel, rng });
  let guard = 0;
  while (state.phase === 'play' && guard++ < 500) {
    let move;
    if (state.current === 0) {
      const moves = Engine.legalMoves(state);
      if (humanPolicy === 'optimal') move = Engine.bestMove(state);
      else move = moves[Math.floor(rng() * moves.length)];
    } else {
      move = AI.choose(state, aiLevel, rng);
    }
    state = Engine.applyMove(state, move.row, move.index);
  }
  return { humanWin: state.winner === 0, moves: state.moveCount };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const levels = ['easy', 'medium', 'hard', 'master'];
  const policies = ['random', 'optimal'];
  const rows = [];

  for (const policy of policies) {
    for (const level of levels) {
      const rng = mulberry32(opts.seed + (policy === 'optimal' ? 1000 : 0) + levels.indexOf(level) * 17);
      let wins = 0;
      let totalMoves = 0;
      for (let i = 0; i < opts.games; i++) {
        const result = play(level, policy, rng);
        if (result.humanWin) wins++;
        totalMoves += result.moves;
      }
      rows.push({ policy, level, winRate: wins / opts.games, avgMoves: totalMoves / opts.games });
    }
  }

  const label = (l) => l.charAt(0).toUpperCase() + l.slice(1);
  console.log('Stones balance sim — ' + opts.games + ' games per cell, seed ' + opts.seed);
  console.log('');
  console.log('AI seat  | Human seat | Human win rate | Avg moves');
  console.log('---------+----------+---------------+----------');
  for (const policy of policies) {
    for (const level of levels) {
      const r = rows.find(x => x.policy === policy && x.level === level);
      console.log(
        label(level).padEnd(9) + ' | ' + policy.padEnd(10) + ' | ' +
        (r.winRate * 100).toFixed(1).padStart(6) + '%       | ' +
        r.avgMoves.toFixed(1).padStart(10)
      );
    }
    console.log('');
  }
}

main();