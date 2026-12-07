/* Stones — record keeping and achievement evaluation.
 *
 * Pure over the save object: recordGame mutates the save and reports which
 * achievements were just unlocked. No DOM, no timers, no storage, so the
 * rules can be unit-tested in Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StonesStats = api;
}(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MAX_RECENT = 30;
  const FLASH_MS = 5000;

  const ACHIEVEMENTS = [
    { id: 'first-win', name: 'First victory', desc: 'Win your first game.', icon: '★', test: (s) => s.wins >= 1 },
    { id: 'clean-sweep', name: 'Clean sweep', desc: 'Win three games in a row.', icon: '◆', test: (s) => s.currentWinStreak >= 3 },
    { id: 'hot-streak', name: 'Hot streak', desc: 'Win five games in a row.', icon: '⚡', test: (s) => s.currentWinStreak >= 5 },
    { id: 'ten-strong', name: 'Ten strong', desc: 'Reach 10 total wins.', icon: '10', test: (s) => s.wins >= 10 },
    { id: 'veteran', name: 'Veteran', desc: 'Reach 25 total wins.', icon: '★', test: (s) => s.wins >= 25 },
    { id: 'hard-way', name: 'Hard way', desc: 'Win three games on Hard.', icon: 'H', test: (s) => s.difficultyStats.hard.wins >= 3 },
    { id: 'easy-study', name: 'Easy study', desc: 'Win five games on Easy.', icon: 'E', test: (s) => s.difficultyStats.easy.wins >= 5 },
    { id: 'comeback', name: 'Comeback', desc: 'Win after losing twice in a row.', icon: '↺', test: (s, ctx) => {
        const r = s.recentGames.slice(0, 3).map(g => g.result);
        return r.length === 3 && r[0] === 'win' && r[1] === 'loss' && r[2] === 'loss';
      } },
    { id: 'speedrunner', name: 'Speedrunner', desc: 'Win a match in under a minute.', icon: '◷', test: (s, ctx) => !!ctx && ctx.result === 'win' && ctx.durationMs < 60000 },
    { id: 'iron-wall', name: 'Iron wall', desc: 'Lose five games on Hard.', icon: '!', test: (s) => s.difficultyStats.hard.losses >= 5 },
    { id: 'all-difficulties', name: 'All difficulties', desc: 'Win one game on Easy, Medium and Hard.', icon: '◆', test: (s) => s.difficultyStats.easy.wins > 0 && s.difficultyStats.medium.wins > 0 && s.difficultyStats.hard.wins > 0 },
    { id: 'master-student', name: 'Master student', desc: 'Lose three games on Master.', icon: 'M', test: (s) => s.difficultyStats.master.losses >= 3 },

    /* --- speed --- */
    { id: 'flash', name: 'The Flash', desc: 'Win a game in under 5 seconds.', icon: '💨', test: (s, ctx) => !!ctx && ctx.result === 'win' && ctx.durationMs < FLASH_MS },
    { id: 'reverse-flash', name: 'Reverse Flash', desc: 'Lose a game in under 5 seconds.', icon: '🐢', test: (s, ctx) => !!ctx && ctx.result === 'loss' && ctx.durationMs < FLASH_MS },

    /* --- losing streaks --- */
    { id: 'first-loss', name: 'First loss', desc: 'Lose your first game.', icon: '✕', test: (s) => s.losses >= 1 },
    { id: 'stumble', name: 'Stumble', desc: 'Lose three games in a row.', icon: '↓', test: (s) => s.currentLossStreak >= 3 },
    { id: 'spiral', name: 'Spiral', desc: 'Lose five games in a row.', icon: '⤓', test: (s) => s.currentLossStreak >= 5 },
    { id: 'black-hole', name: 'Black hole', desc: 'Lose ten games in a row.', icon: '◉', test: (s) => s.currentLossStreak >= 10 },
    { id: 'climb', name: 'Climb back', desc: 'Win after losing four games in a row.', icon: '↗', test: (s, ctx) => !!ctx && ctx.lossStreakBefore >= 4 },
    { id: 'blow-it', name: 'Blow it', desc: 'Lose a game after winning five in a row.', icon: '💥', test: (s, ctx) => !!ctx && ctx.winStreakBefore >= 5 },

    /* --- range and volume --- */
    { id: 'regular', name: 'Regular', desc: 'Play 50 games.', icon: '50', test: (s) => s.gamesPlayed >= 50 },
    { id: 'hard-core', name: 'Hard core', desc: 'Win ten games on Hard.', icon: 'H', test: (s) => s.difficultyStats.hard.wins >= 10 },
    { id: 'steady-hand', name: 'Steady hand', desc: 'Win ten games on Medium.', icon: 'M', test: (s) => s.difficultyStats.medium.wins >= 10 },
    { id: 'master-mind', name: "Master's mind", desc: 'Win one game on Master.', icon: 'Ω', test: (s) => s.difficultyStats.master.wins >= 1 },
    { id: 'full-house', name: 'Full house', desc: 'Win one game on every difficulty, including Master.', icon: '♟', test: (s) => s.difficultyStats.easy.wins > 0 && s.difficultyStats.medium.wins > 0 && s.difficultyStats.hard.wins > 0 && s.difficultyStats.master.wins > 0 },
    { id: 'online-regular', name: 'Regular visitor', desc: 'Play ten online games.', icon: '🌐', test: (s) => s.multiplayer.games >= 10 }
  ];

  function defaultSave() {
    return {
      schemaVersion: 1,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      hardWins: 0,
      masterUnlocked: false,
      masterUnlockedAt: null,
      difficultyStats: {
        easy: { wins: 0, losses: 0 },
        medium: { wins: 0, losses: 0 },
        hard: { wins: 0, losses: 0 },
        master: { wins: 0, losses: 0 }
      },
      longestWinStreak: 0,
      currentWinStreak: 0,
      longestLossStreak: 0,
      currentLossStreak: 0,
      multiplayer: { games: 0, wins: 0, losses: 0 },
      achievements: {},
      recentGames: [],
      seenBoards: []
    };
  }

  function recordGame(save, ctx) {
    ctx = ctx || {};
    const now = typeof ctx.now === 'number' ? ctx.now : Date.now();
    const result = ctx.result === 'win' ? 'win' : 'loss';
    const durationMs = Math.max(0, Number(ctx.durationMs) || 0);
    const mode = ctx.mode || 'ai';
    const difficulty = ctx.difficulty || 'easy';

    if (!save || typeof save !== 'object') throw new Error('recordGame needs a save object');
    if (!save.difficultyStats || typeof save.difficultyStats !== 'object') {
      save.difficultyStats = { easy: { wins: 0, losses: 0 }, medium: { wins: 0, losses: 0 }, hard: { wins: 0, losses: 0 }, master: { wins: 0, losses: 0 } };
    }
    if (!save.multiplayer || typeof save.multiplayer !== 'object') save.multiplayer = { games: 0, wins: 0, losses: 0 };
    if (!save.achievements || typeof save.achievements !== 'object' || Array.isArray(save.achievements)) save.achievements = {};
    if (!Array.isArray(save.recentGames)) save.recentGames = [];
    if (!Number.isFinite(save.currentWinStreak)) save.currentWinStreak = 0;
    if (!Number.isFinite(save.currentLossStreak)) save.currentLossStreak = 0;
    if (!Number.isFinite(save.longestWinStreak)) save.longestWinStreak = 0;
    if (!Number.isFinite(save.longestLossStreak)) save.longestLossStreak = 0;

    const winStreakBefore = save.currentWinStreak;
    const lossStreakBefore = save.currentLossStreak;

    save.gamesPlayed = (save.gamesPlayed || 0) + 1;
    if (result === 'win') save.wins = (save.wins || 0) + 1;
    else save.losses = (save.losses || 0) + 1;

    if (result === 'win') {
      save.currentWinStreak = (save.currentWinStreak || 0) + 1;
      save.longestWinStreak = Math.max(save.longestWinStreak || 0, save.currentWinStreak);
      save.currentLossStreak = 0;
    } else {
      save.currentLossStreak = (save.currentLossStreak || 0) + 1;
      save.longestLossStreak = Math.max(save.longestLossStreak || 0, save.currentLossStreak);
      save.currentWinStreak = 0;
    }

    if (mode === 'ai') {
      const d = save.difficultyStats[difficulty] || save.difficultyStats.easy;
      d.wins = (d.wins || 0) + (result === 'win' ? 1 : 0);
      d.losses = (d.losses || 0) + (result === 'loss' ? 1 : 0);
      if (difficulty === 'hard' && result === 'win') save.hardWins = (save.hardWins || 0) + 1;
    } else {
      save.multiplayer.games = (save.multiplayer.games || 0) + 1;
      save.multiplayer.wins = (save.multiplayer.wins || 0) + (result === 'win' ? 1 : 0);
      save.multiplayer.losses = (save.multiplayer.losses || 0) + (result === 'loss' ? 1 : 0);
    }

    save.recentGames.unshift({
      id: 'g' + now + '_' + Math.random().toString(36).slice(2, 8),
      at: new Date(now).toISOString(),
      mode: mode,
      difficulty: difficulty,
      result: result,
      moves: ctx.moveCount || 0,
      durationMs: durationMs
    });
    if (save.recentGames.length > MAX_RECENT) save.recentGames = save.recentGames.slice(0, MAX_RECENT);

    let unlockedMaster = false;
    if (mode === 'ai' && difficulty === 'hard' && result === 'win') {
      if ((save.hardWins || 0) >= 5 && !save.masterUnlocked) {
        save.masterUnlocked = true;
        save.masterUnlockedAt = new Date(now).toISOString();
        unlockedMaster = true;
      }
    }

    const evalCtx = {
      result: result,
      durationMs: durationMs,
      difficulty: difficulty,
      mode: mode,
      winStreakBefore: winStreakBefore,
      lossStreakBefore: lossStreakBefore
    };

    const fresh = [];
    for (const a of ACHIEVEMENTS) {
      if (save.achievements[a.id]) continue;
      let unlocked = false;
      try { unlocked = !!a.test(save, evalCtx); }
      catch (e) { unlocked = false; }
      if (unlocked) {
        save.achievements[a.id] = new Date(now).toISOString();
        fresh.push(a);
      }
    }

    return { fresh: fresh, unlockedMaster: unlockedMaster };
  }

  return {
    FLASH_MS: FLASH_MS,
    ACHIEVEMENTS: ACHIEVEMENTS,
    defaultSave: defaultSave,
    recordGame: recordGame
  };
}));