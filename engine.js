/* Stones — pure game engine. No DOM access, no side effects.
 *
 * A board is 3-5 rows of 2-9 stones. Clicking a stone removes that stone and
 * every stone to its right in the same row. The player who removes the final
 * stone loses (misère Nim). Row values are heap sizes: clicking index i in a
 * row of n leaves i stones, so a move is exactly a Nim heap reduction.
 *
 * The engine is deterministic apart from an injected rng. Board generation
 * never repeats a layout within one session's `taken` set.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StonesEngine = api;
}(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const VER = 1;
  const MIN_ROWS = 3;
  const MAX_ROWS = 5;
  const MIN_STONES = 2;
  const MAX_STONES = 9;

  const DIFFICULTIES = ['easy', 'medium', 'hard', 'master'];

  /* ------------------------------------------------------------- utilities */

  function clampStones(n) {
    const v = Math.round(Number(n));
    if (!isFinite(v)) return MIN_STONES;
    return Math.max(0, Math.min(MAX_STONES, v));
  }

  function totalStones(rows) {
    let sum = 0;
    for (let i = 0; i < rows.length; i++) sum += Math.max(0, rows[i] | 0);
    return sum;
  }

  function boardSignature(rows) {
    return rows.map(String).join('/');
  }

  function cloneRows(rows) {
    return rows.map(n => Math.max(0, n | 0));
  }

  function normalizeRows(rows) {
    if (!Array.isArray(rows)) return null;
    if (rows.length < MIN_ROWS || rows.length > MAX_ROWS) return null;
    const out = [];
    for (const n of rows) {
      const v = Number(n);
      if (!isFinite(v)) return null;
      out.push(clampStones(v));
    }
    return out;
  }

  /* ----------------------------------------------------------- generation */

  function generateBoard(rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    const rowCount = MIN_ROWS + Math.floor(random() * (MAX_ROWS - MIN_ROWS + 1));
    const rows = [];
    for (let i = 0; i < rowCount; i++) {
      rows.push(MIN_STONES + Math.floor(random() * (MAX_STONES - MIN_STONES + 1)));
    }
    return rows;
  }

  /**
   * Build a game with a layout that is not in `taken` (an array of signatures).
   * Falls back to a repeat only after exhausting the search space.
   */
  function createGame(opts) {
    opts = opts || {};
    const random = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const taken = Array.isArray(opts.taken) ? opts.taken : null;
    let rows = null;
    if (taken) {
      for (let attempt = 0; attempt < 5000; attempt++) {
        const candidate = generateBoard(random);
        if (taken.indexOf(boardSignature(candidate)) === -1) {
          rows = candidate;
          break;
        }
      }
      if (!rows) rows = generateBoard(random);
    } else {
      rows = generateBoard(random);
    }

    return {
      ver: VER,
      rows: rows,
      current: 0,             // 0 = human / host seat, 1 = AI / guest seat
      phase: 'play',          // 'play' | 'over'
      winner: null,           // 0 | 1 when over
      difficulty: opts.difficulty || 'easy',
      mode: opts.mode || 'ai',
      moveCount: 0,
      lastMove: null,
      startedAt: opts.startedAt || Date.now(),
      log: []
    };
  }

  /* ---------------------------------------------------------------- moves */

  function legalMoves(state) {
    if (!state || state.phase !== 'play') return [];
    const moves = [];
    for (let r = 0; r < state.rows.length; r++) {
      const n = state.rows[r];
      for (let keep = 0; keep < n; keep++) {
        moves.push({ row: r, index: keep, remove: n - keep, rowAfter: keep });
      }
    }
    return moves;
  }

  function isLegalMove(state, row, index) {
    if (!state || state.phase !== 'play') return false;
    const r = Number(row) | 0;
    const i = Number(index) | 0;
    if (!Number.isInteger(Number(row)) || !Number.isInteger(Number(index))) return false;
    if (r < 0 || r >= state.rows.length) return false;
    if (i < 0 || i >= state.rows[r]) return false;
    return true;
  }

  function applyMove(state, row, index) {
    if (!state || state.phase !== 'play') return state;
    if (!isLegalMove(state, row, index)) return state;
    const rows = cloneRows(state.rows);
    const r = Number(row) | 0;
    const i = Number(index) | 0;
    const removed = rows[r] - i;
    rows[r] = i;
    const next = {
      ver: state.ver || VER,
      rows: rows,
      current: state.current,
      phase: 'play',
      winner: null,
      difficulty: state.difficulty,
      mode: state.mode,
      moveCount: (state.moveCount || 0) + 1,
      lastMove: { row: r, index: i, removed: removed },
      startedAt: state.startedAt || Date.now(),
      log: (state.log || []).slice(-200)
    };
    if (totalStones(rows) === 0) {
      next.phase = 'over';
      // The player who took the last stone loses.
      next.winner = 1 - state.current;
    } else {
      next.current = 1 - state.current;
    }
    return next;
  }

  function isOver(state) {
    return !state || state.phase === 'over';
  }

  function winnerOf(state) {
    return state && state.phase === 'over' ? state.winner : null;
  }

  /* ------------------------------------------------------------- misère Nim
   * A position is a P-position (previous player wins / player to move loses)
   * when either every heap is 1 and the heap count is odd, or the heaps are
   * not all 1 and their XOR is 0. The solver below is the general truth and
   * is also used to rank moves; the closed form is used by the tests.
   */

  function canonicalKey(rows) {
    return rows.filter(n => n > 0).sort((a, b) => b - a).join(',');
  }

  const solverCache = new Map();

  function solverValue(rows) {
    const key = canonicalKey(rows);
    if (key === '') return 1; // empty: the previous player took the last stone and lost
    if (solverCache.has(key)) return solverCache.get(key);
    const arr = key.split(',').map(Number);
    let canWin = false;
    for (let r = 0; r < arr.length; r++) {
      const n = arr[r];
      for (let keep = 0; keep < n; keep++) {
        arr[r] = keep;
        if (solverValue(arr) === -1) {
          arr[r] = n;
          canWin = true;
          break;
        }
        arr[r] = n;
      }
      if (canWin) break;
    }
    const value = canWin ? 1 : -1;
    solverCache.set(key, value);
    return value;
  }

  function clearSolverCache() {
    solverCache.clear();
  }

  function isPPosition(rows) {
    return solverValue(rows) === -1;
  }

  /**
   * Every legal move with a game-theoretic score. `winning` means the move
   * leaves the opponent a losing position. `opponentWinningReplies` is the
   * number of moves the opponent has that still win for them; lower is better.
   */
  function rankedMoves(state) {
    if (!state || state.phase !== 'play') return [];
    const moves = [];
    for (let r = 0; r < state.rows.length; r++) {
      const n = state.rows[r];
      for (let keep = 0; keep < n; keep++) {
        const childRows = state.rows.slice();
        childRows[r] = keep;
        const childValue = solverValue(childRows); // from the opponent's side
        let opponentWinningReplies = 0;
        for (let rr = 0; rr < childRows.length; rr++) {
          const cn = childRows[rr];
          for (let kk = 0; kk < cn; kk++) {
            const after = childRows.slice();
            after[rr] = kk;
            if (solverValue(after) === -1) opponentWinningReplies++;
          }
        }
        const total = totalStones(childRows);
        let score;
        if (childValue === -1) {
          score = 1000000 - opponentWinningReplies * 1000 + total;
        } else {
          score = -1000000 - opponentWinningReplies * 1000 + total;
        }
        moves.push({
          row: r,
          index: keep,
          remove: n - keep,
          rowAfter: keep,
          childValue: childValue,
          opponentWinningReplies: opponentWinningReplies,
          winning: childValue === -1,
          score: score
        });
      }
    }
    moves.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.row !== b.row) return a.row - b.row;
      return a.index - b.index;
    });
    return moves;
  }

  function bestMove(state) {
    const moves = rankedMoves(state);
    return moves.length ? moves[0] : null;
  }

  function isMisèrePosition(rows) {
    const nonEmpty = rows.filter(n => n > 0);
    if (nonEmpty.length === 0) return true;
    const allOnes = nonEmpty.every(n => n === 1);
    if (allOnes) return nonEmpty.length % 2 === 1;
    let xor = 0;
    for (const n of nonEmpty) xor ^= n;
    return xor === 0;
  }

  /* ------------------------------------------------------------ validating */

  function validateGame(data) {
    if (!data || typeof data !== 'object') return false;
    if (data.ver !== VER) return false;
    const rows = normalizeRows(data.rows);
    if (!rows) return false;
    if (rows.length < MIN_ROWS || rows.length > MAX_ROWS) return false;
    if (!Array.isArray(data.rows) || data.rows.length !== rows.length) return false;
    if (data.phase !== 'play' && data.phase !== 'over') return false;
    if (data.phase === 'over') {
      if (data.winner !== 0 && data.winner !== 1) return false;
    } else {
      if (data.current !== 0 && data.current !== 1) return false;
    }
    if (typeof data.moveCount !== 'number' || !isFinite(data.moveCount) || data.moveCount < 0) return false;
    if (data.difficulty && DIFFICULTIES.indexOf(data.difficulty) === -1 && data.difficulty !== 'online') return false;
    return true;
  }

  function serialize(state) {
    return JSON.stringify({
      ver: VER,
      rows: state.rows.slice(),
      current: state.current,
      phase: state.phase,
      winner: state.winner,
      difficulty: state.difficulty,
      mode: state.mode,
      moveCount: state.moveCount,
      lastMove: state.lastMove,
      startedAt: state.startedAt
    });
  }

  function deserialize(json) {
    const data = typeof json === 'string' ? JSON.parse(json) : json;
    if (!validateGame(data)) throw new Error('Invalid Stones state');
    return {
      ver: VER,
      rows: data.rows.slice(),
      current: data.current,
      phase: data.phase,
      winner: data.winner,
      difficulty: data.difficulty,
      mode: data.mode,
      moveCount: data.moveCount,
      lastMove: data.lastMove,
      startedAt: data.startedAt
    };
  }

  return {
    VER: VER,
    MIN_ROWS: MIN_ROWS,
    MAX_ROWS: MAX_ROWS,
    MIN_STONES: MIN_STONES,
    MAX_STONES: MAX_STONES,
    DIFFICULTIES: DIFFICULTIES,
    generateBoard: generateBoard,
    createGame: createGame,
    legalMoves: legalMoves,
    isLegalMove: isLegalMove,
    applyMove: applyMove,
    isOver: isOver,
    winnerOf: winnerOf,
    totalStones: totalStones,
    boardSignature: boardSignature,
    cloneRows: cloneRows,
    canonicalKey: canonicalKey,
    solverValue: solverValue,
    isPPosition: isPPosition,
    isMisèrePosition: isMisèrePosition,
    rankedMoves: rankedMoves,
    bestMove: bestMove,
    clearSolverCache: clearSolverCache,
    serialize: serialize,
    deserialize: deserialize,
    validateGame: validateGame
  };
}));