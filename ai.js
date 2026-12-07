/* Stones — difficulty AI. Pure functions over the engine.
 *
 * Easy   : uniform random legal move.
 * Medium : 30% best, 40% average, 30% random.
 * Hard   : 70% best move; 30% a deliberate mistake, preferring the strongest
 *          available one and then the next. Occasional sub-optimal play.
 * Master : always the strongest move (exact normal-Nim solver).
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StonesAI = api;
}(typeof self !== 'undefined' ? self : globalThis, function (root) {
  'use strict';

  const Engine = root.StonesEngine || (typeof module !== 'undefined' && module.exports
    ? require('./engine.js')
    : null);

  function pick(list, random) {
    if (!list.length) return null;
    return list[Math.floor(random() * list.length) % list.length];
  }

  function choose(state, difficulty, rng) {
    if (!state || state.phase !== 'play') return null;
    const random = typeof rng === 'function' ? rng : Math.random;
    const ranked = Engine.rankedMoves(state);
    if (!ranked.length) return null;
    const level = difficulty || 'easy';

    if (level === 'easy') return pick(ranked, random);

    if (level === 'master') return ranked[0];

    if (level === 'hard') {
      const roll = random();
      if (roll < 0.70) return ranked[0];
      // The remaining 30% is the spec's "occasionally sub-optimal":
      // take the strongest move that does not win the position, preferring
      // the best available mistake, then the next one.
      const mistakes = ranked.filter(m => !m.winning);
      if (roll < 0.90) {
        // A single-move position has no mistake to take; play the only move.
        return pick(mistakes.length ? mistakes : ranked, random);
      }
      const secondMistakes = mistakes.slice(1);
      const fallback = ranked.length > 1 ? ranked.slice(1) : ranked;
      return pick(secondMistakes.length ? secondMistakes : fallback, random);
    }

    // medium
    const roll = random();
    if (roll < 0.30) return ranked[0];
    if (roll < 0.70) return averageMove(ranked, random);
    return pick(ranked, random);
  }

  function averageMove(ranked, random) {
    if (ranked.length <= 1) return ranked[0] || null;
    if (ranked.length === 2) return ranked[1];
    const scores = ranked.map(m => m.score).sort((a, b) => a - b);
    const median = scores[Math.floor(scores.length / 2)];
    let best = ranked[1];
    let bestDistance = Infinity;
    for (const move of ranked) {
      if (move === ranked[0]) continue;
      const distance = Math.abs(move.score - median);
      if (distance < bestDistance - 1e-9) {
        bestDistance = distance;
        best = move;
      } else if (Math.abs(distance - bestDistance) < 1e-9 && random() < 0.5) {
        best = move;
      }
    }
    return best;
  }

  function thinkDelay(level) {
    if (level === 'easy') return 420;
    if (level === 'medium') return 700;
    if (level === 'hard') return 950;
    return 1150;
  }

  return { choose: choose, thinkDelay: thinkDelay, averageMove: averageMove };
}));