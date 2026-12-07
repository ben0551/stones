/* Stones — UI controller.
 *
 * Screens, rendering, input, save data, achievements and online handoff.
 * The engine stays pure; this file only renders state and reacts to input.
 */
(function () {
  'use strict';

  const Engine = window.StonesEngine;
  const AI = window.StonesAI;
  const sound = new window.StonesSound();
  const Online = window.StonesOnline;

  const $ = (id) => document.getElementById(id);
  const SAVE_KEY = 'stones.save.v1';
  const PREFS_KEY = 'stones.prefs.v1';
  const SCHEMA_VERSION = 1;
  const MAX_RECENT = 30;
  const MAX_SEEN = 40000; // the full board space is 37,376 layouts
  const REMOVE_MS = 220;

  const DIFFICULTY_LABEL = { easy: 'Easy', medium: 'Medium', hard: 'Hard', master: 'Master', online: 'Online' };

  const ACHIEVEMENTS = [
    { id: 'first-win', name: 'First victory', desc: 'Win your first game.', icon: '★', test: (s) => s.wins >= 1 },
    { id: 'clean-sweep', name: 'Clean sweep', desc: 'Win three games in a row.', icon: '◆', test: (s) => s.currentWinStreak >= 3 },
    { id: 'hot-streak', name: 'Hot streak', desc: 'Win five games in a row.', icon: '⚡', test: (s) => s.currentWinStreak >= 5 },
    { id: 'ten-strong', name: 'Ten strong', desc: 'Reach 10 total wins.', icon: '10', test: (s) => s.wins >= 10 },
    { id: 'veteran', name: 'Veteran', desc: 'Reach 25 total wins.', icon: '★', test: (s) => s.wins >= 25 },
    { id: 'hard-way', name: 'Hard way', desc: 'Win three games on Hard.', icon: 'H', test: (s) => s.difficultyStats.hard.wins >= 3 },
    { id: 'easy-study', name: 'Easy study', desc: 'Win five games on Easy.', icon: 'E', test: (s) => s.difficultyStats.easy.wins >= 5 },
    { id: 'comeback', name: 'Comeback', desc: 'Win after losing twice in a row.', icon: '↺', test: (s) => {
        const r = s.recentGames.slice(0, 3).map(g => g.result);
        return r.length === 3 && r[0] === 'win' && r[1] === 'loss' && r[2] === 'loss';
      } },
    { id: 'speedrunner', name: 'Speedrunner', desc: 'Win a match in under a minute.', icon: '◷', test: (s, ctx) => !!ctx && ctx.result === 'win' && ctx.durationMs < 60000 },
    { id: 'iron-wall', name: 'Iron wall', desc: 'Lose five games on Hard.', icon: '!', test: (s) => s.difficultyStats.hard.losses >= 5 },
    { id: 'all-difficulties', name: 'All difficulties', desc: 'Win one game on Easy, Medium and Hard.', icon: '◆', test: (s) => s.difficultyStats.easy.wins > 0 && s.difficultyStats.medium.wins > 0 && s.difficultyStats.hard.wins > 0 },
    { id: 'master-student', name: 'Master student', desc: 'Lose three games on Master.', icon: 'M', test: (s) => s.difficultyStats.master.losses >= 3 }
  ];

  const App = {
    save: null,
    prefs: { theme: 'dark', sound: false, music: false },
    screen: 'home',
    state: null,
    mode: null,          // 'ai' | 'online'
    difficulty: null,
    mySeat: 0,
    session: null,
    busy: false,
    finished: false,
    thinkingTimer: null,
    gameStartedAt: 0,
    confirmCallback: null
  };

  const errors = [];

  /* ------------------------------------------------------------- utilities */

  function num(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : (fallback || 0);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function defaultSave() {
    return {
      schemaVersion: SCHEMA_VERSION,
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
      multiplayer: { games: 0, wins: 0, losses: 0 },
      achievements: {},
      recentGames: [],
      seenBoards: []
    };
  }

  function sanitizeSave(raw) {
    const base = defaultSave();
    if (!raw || typeof raw !== 'object') return base;
    const save = Object.assign(base, raw);
    save.schemaVersion = SCHEMA_VERSION;
    save.gamesPlayed = num(save.gamesPlayed);
    save.wins = num(save.wins);
    save.losses = num(save.losses);
    save.hardWins = num(save.hardWins);
    save.longestWinStreak = num(save.longestWinStreak);
    save.currentWinStreak = num(save.currentWinStreak);
    save.masterUnlocked = !!save.masterUnlocked || save.hardWins >= 5;
    if (save.masterUnlocked && !save.masterUnlockedAt) save.masterUnlockedAt = new Date().toISOString();
    if (!save.difficultyStats || typeof save.difficultyStats !== 'object') save.difficultyStats = defaultSave().difficultyStats;
    ['easy', 'medium', 'hard', 'master'].forEach((key) => {
      const d = save.difficultyStats[key] || {};
      save.difficultyStats[key] = { wins: num(d.wins), losses: num(d.losses) };
    });
    if (!save.multiplayer || typeof save.multiplayer !== 'object') save.multiplayer = { games: 0, wins: 0, losses: 0 };
    save.multiplayer.games = num(save.multiplayer.games);
    save.multiplayer.wins = num(save.multiplayer.wins);
    save.multiplayer.losses = num(save.multiplayer.losses);
    if (!save.achievements || typeof save.achievements !== 'object' || Array.isArray(save.achievements)) {
      save.achievements = {};
    }
    if (!Array.isArray(save.recentGames)) save.recentGames = [];
    save.recentGames = save.recentGames.slice(0, MAX_RECENT).map((g) => ({
      id: String(g && g.id ? g.id : ''),
      at: String(g && g.at ? g.at : new Date().toISOString()),
      mode: g && (g.mode === 'online' || g.mode === 'ai') ? g.mode : 'ai',
      difficulty: DIFFICULTY_LABEL[g && g.difficulty] ? g.difficulty : 'easy',
      result: g && g.result === 'win' ? 'win' : 'loss',
      moves: num(g && g.moves),
      durationMs: num(g && g.durationMs)
    }));
    if (!Array.isArray(save.seenBoards)) save.seenBoards = [];
    save.seenBoards = save.seenBoards.filter(s => typeof s === 'string').slice(0, MAX_SEEN);
    return save;
  }

  function loadSave() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return defaultSave();
      return sanitizeSave(JSON.parse(raw));
    } catch (e) {
      return defaultSave();
    }
  }

  function saveNow() {
    if (!App.save) return;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(App.save));
    } catch (e) { /* storage full or unavailable */ }
  }

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      const prefs = raw ? JSON.parse(raw) : {};
      return {
        theme: prefs.theme === 'light' ? 'light' : 'dark',
        sound: !!prefs.sound,
        music: !!prefs.music
      };
    } catch (e) {
      return { theme: 'dark', sound: false, music: false };
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(App.prefs));
    } catch (e) { /* ignore */ }
  }

  function fmtDate(iso) {
    try {
      return new Date(iso).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
    } catch (e) {
      return '';
    }
  }

  function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '0:00';
    const total = Math.round(ms / 1000);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function toast(message, type) {
    const layer = $('toast-layer');
    if (!layer) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = message;
    layer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 220ms ease';
      setTimeout(() => el.remove(), 240);
    }, 4200);
  }

  /* ----------------------------------------------------------------- save */

  function recordGame(result, durationMs) {
    const now = Date.now();
    const mode = App.mode || 'ai';
    const difficulty = App.difficulty || 'easy';
    App.save.gamesPlayed++;
    if (result === 'win') App.save.wins++;
    else App.save.losses++;

    if (result === 'win') {
      App.save.currentWinStreak++;
      App.save.longestWinStreak = Math.max(App.save.longestWinStreak, App.save.currentWinStreak);
    } else {
      App.save.currentWinStreak = 0;
    }

    if (mode === 'ai') {
      const d = App.save.difficultyStats[difficulty] || App.save.difficultyStats.easy;
      d.wins += result === 'win' ? 1 : 0;
      d.losses += result === 'loss' ? 1 : 0;
      if (difficulty === 'hard' && result === 'win') App.save.hardWins++;
    } else {
      const m = App.save.multiplayer;
      m.games++;
      m.wins += result === 'win' ? 1 : 0;
      m.losses += result === 'loss' ? 1 : 0;
    }

    App.save.recentGames.unshift({
      id: 'g' + now + '_' + Math.random().toString(36).slice(2, 8),
      at: new Date(now).toISOString(),
      mode: mode,
      difficulty: difficulty,
      result: result,
      moves: App.state ? App.state.moveCount : 0,
      durationMs: durationMs
    });
    App.save.recentGames = App.save.recentGames.slice(0, MAX_RECENT);

    let unlockedMaster = false;
    if (mode === 'ai' && difficulty === 'hard' && result === 'win') {
      if (App.save.hardWins >= 5 && !App.save.masterUnlocked) {
        App.save.masterUnlocked = true;
        App.save.masterUnlockedAt = new Date(now).toISOString();
        unlockedMaster = true;
      }
    }

    const fresh = [];
    for (const a of ACHIEVEMENTS) {
      if (App.save.achievements[a.id]) continue;
      let unlocked = false;
      try { unlocked = !!a.test(App.save, { result: result, durationMs: durationMs, difficulty: difficulty, mode: mode }); }
      catch (e) { unlocked = false; }
      if (unlocked) {
        App.save.achievements[a.id] = new Date(now).toISOString();
        fresh.push(a);
      }
    }

    saveNow();
    return { fresh: fresh, unlockedMaster: unlockedMaster };
  }

  /* ---------------------------------------------------------------- screens */

  const SCREENS = ['home', 'difficulty', 'game', 'end', 'history', 'online'];

  function showScreen(name) {
    App.screen = name;
    SCREENS.forEach((s) => {
      const el = $('screen-' + s);
      if (el) el.hidden = s !== name;
    });
    window.scrollTo(0, 0);
    if (name === 'history') renderHistory();
    if (name === 'difficulty') renderDifficultyCards();
    if (name === 'home') {
      updateHomeSummary();
      renderDifficultyCards();
    }
    if (name === 'online') resetOnlineUi();
  }

  function clearTimers() {
    if (App.thinkingTimer) {
      clearTimeout(App.thinkingTimer);
      App.thinkingTimer = null;
    }
  }

  function goHome() {
    clearTimers();
    if (App.session) {
      try { App.session.leave(); } catch (e) { /* ignore */ }
      App.session = null;
    }
    App.state = null;
    App.mode = null;
    App.difficulty = null;
    App.mySeat = 0;
    App.busy = false;
    App.finished = false;
    showScreen('home');
  }

  function updateHomeSummary() {
    const el = $('save-summary');
    if (!el) return;
    const s = App.save;
    if (!s.gamesPlayed) {
      el.textContent = 'No games recorded yet';
    } else {
      el.textContent = s.wins + ' win' + (s.wins === 1 ? '' : 's') + ' · ' + s.losses + ' loss' + (s.losses === 1 ? '' : 's');
    }
  }

  /* --------------------------------------------------------------- theme */

  function applyTheme(theme) {
    App.prefs.theme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', App.prefs.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', App.prefs.theme === 'light' ? '#f1f1ee' : '#000000');
    updateThemeLabels();
    savePrefs();
  }

  function updateThemeLabels() {
    const isLight = App.prefs.theme === 'light';
    const label = isLight ? 'Dark mode' : 'Light mode';
    const themeButtons = [$('btn-theme'), $('btn-game-theme')];
    themeButtons.forEach((b) => { if (b) b.textContent = label; });
  }

  function updateSoundLabels() {
    const on = App.prefs.sound;
    const label = on ? 'Sound: on' : 'Sound: off';
    [$('btn-sound'), $('btn-game-sound')].forEach((b) => {
      if (!b) return;
      b.textContent = label;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  async function setSound(on) {
    const ok = await sound.setEnabled(on);
    App.prefs.sound = ok;
    if (ok) sound.setMusicEnabled(true);
    savePrefs();
    updateSoundLabels();
    if (!ok) toast('Audio is not available in this browser.', 'error');
  }

  async function toggleSound() {
    await setSound(!App.prefs.sound);
    if (App.prefs.sound) sound.play('click');
  }

  function toggleTheme() {
    applyTheme(App.prefs.theme === 'light' ? 'dark' : 'light');
  }

  /* ------------------------------------------------------------ difficulty */

  function renderDifficultyCards() {
    const grid = $('difficulty-grid');
    if (!grid) return;
    grid.innerHTML = '';
    const list = [
      { key: 'easy', name: 'Easy', desc: 'Random moves. A gentle way to learn the shape of the game.' },
      { key: 'medium', name: 'Medium', desc: 'Thinks ahead, but still makes mistakes.' },
      { key: 'hard', name: 'Hard', desc: 'Plays the strategy. Expect it to challenge you.' }
    ];
    if (App.save.masterUnlocked) {
      list.push({ key: 'master', name: 'Master', desc: 'Perfect play. Do not mistake this for a tutorial.' });
    }
    list.forEach((d) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'diff-card' + (d.key === 'master' ? ' master' : '');
      btn.dataset.difficulty = d.key;
      const name = document.createElement('span');
      name.className = 'diff-name';
      name.textContent = d.name;
      const desc = document.createElement('span');
      desc.className = 'diff-desc';
      desc.textContent = d.desc;
      btn.appendChild(name);
      btn.appendChild(desc);
      btn.addEventListener('click', () => startAiGame(d.key));
      grid.appendChild(btn);
    });
  }

  function startAiGame(difficulty) {
    if (!App.save.masterUnlocked && difficulty === 'master') return;
    clearTimers();
    const state = Engine.createGame({
      difficulty: difficulty,
      mode: 'ai',
      rng: Math.random,
      taken: App.save.seenBoards.slice()
    });
    App.save.seenBoards.unshift(Engine.boardSignature(state.rows));
    App.save.seenBoards = App.save.seenBoards.slice(0, MAX_SEEN);
    saveNow();

    App.state = state;
    App.mode = 'ai';
    App.difficulty = difficulty;
    App.mySeat = 0;
    App.busy = false;
    App.finished = false;
    App.gameStartedAt = Date.now();
    showScreen('game');
    renderBoard(true);
    updateHud('Your Turn');
    sound.play('click');
  }

  /* ---------------------------------------------------------------- board */

  function renderBoard(animate) {
    const board = $('board');
    if (!board) return;
    board.innerHTML = '';
    if (!App.state) return;
    const rows = App.state.rows;
    let rendered = 0;
    for (let r = 0; r < rows.length; r++) {
      const n = rows[r] | 0;
      if (n <= 0) continue;
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', 'Row ' + (r + 1) + ', ' + n + ' stones');
      for (let i = 0; i < n; i++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'stone' + (animate ? ' appear' : '');
        btn.dataset.row = String(r);
        btn.dataset.index = String(i);
        btn.setAttribute('aria-label', 'Row ' + (r + 1) + ', stone ' + (i + 1) + ' of ' + n);
        row.appendChild(btn);
        rendered++;
      }
      board.appendChild(row);
    }
    if (!rendered) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No stones left.';
      board.appendChild(empty);
    }
  }

  function updateHud(preferred) {
    const st = App.state;
    if (!st) return;
    const difficultyEl = $('difficulty-text');
    if (difficultyEl) {
      difficultyEl.textContent = App.mode === 'online'
        ? 'Online · 2 players'
        : 'Difficulty: ' + (DIFFICULTY_LABEL[App.difficulty] || App.difficulty);
    }
    $('moves-text').textContent = 'Move ' + st.moveCount;
    $('stones-left').textContent = 'Stones: ' + Engine.totalStones(st.rows);

    let text = 'Your Turn';
    let thinking = false;
    if (st.phase === 'over') {
      text = 'Match complete';
    } else if (App.mode === 'ai') {
      if (st.current === 0) { text = 'Your Turn'; thinking = false; }
      else { text = 'AI Thinking'; thinking = true; }
    } else {
      if (st.current === App.mySeat) { text = 'Your Turn'; thinking = false; }
      else { text = "Opponent's Turn"; thinking = true; }
    }
    const turnEl = $('turn-text');
    if (turnEl) {
      turnEl.textContent = preferred || text;
      turnEl.classList.toggle('thinking', thinking);
    }
    const status = $('status');
    if (status) {
      if (st.phase === 'over') status.textContent = '';
      else if (canAct()) status.textContent = 'Click a stone to remove it and everything to its right.';
      else status.textContent = 'Waiting for the other player.';
    }
  }

  function canAct() {
    if (!App.state || App.state.phase !== 'play' || App.busy || App.finished) return false;
    if (App.mode === 'ai') return App.state.current === 0;
    return App.state.current === App.mySeat;
  }

  function focusFirstStone() {
    if (!canAct()) return;
    const btn = document.querySelector('#board .stone');
    if (btn) btn.focus();
  }

  function setTurn(text) {
    const turnEl = $('turn-text');
    if (turnEl) turnEl.textContent = text;
  }

  function clearPreview() {
    document.querySelectorAll('#board .stone.will-remove, #board .stone.selected').forEach((el) => {
      el.classList.remove('will-remove', 'selected');
    });
  }

  function previewStone(stone) {
    if (!canAct()) return;
    const row = Number(stone.dataset.row);
    const index = Number(stone.dataset.index);
    if (!Number.isInteger(row) || !Number.isInteger(index)) return;
    clearPreview();
    const stones = document.querySelectorAll('#board .stone');
    stones.forEach((el) => {
      const r = Number(el.dataset.row);
      const i = Number(el.dataset.index);
      if (r === row && i >= index) el.classList.add('will-remove');
      if (el === stone) el.classList.add('selected');
    });
  }

  function animateRemoval(before, row, index, done) {
    const stones = document.querySelectorAll('#board .stone[data-row="' + row + '"][data-index="' + index + '"]');
    stones.forEach((el) => el.classList.add('removing'));
    setTimeout(done, REMOVE_MS);
  }

  /* ----------------------------------------------------------------- input */

  function onBoardClick(row, index) {
    if (!canAct()) return;
    if (!Engine.isLegalMove(App.state, row, index)) return;
    const before = App.state;
    const next = Engine.applyMove(before, row, index);
    if (App.mode === 'online' && App.mySeat === 1) {
      // Guest: the host is authoritative. Optimistically preview, then wait.
      App.busy = true;
      clearPreview();
      sound.play('place');
      animateRemoval(before, row, index, () => {
        setTurn('Waiting for opponent…');
        updateHud();
      });
      App.session.guestMove(row, index);
      return;
    }

    App.busy = true;
    clearPreview();
    sound.play('place');
    animateRemoval(before, row, index, () => {
      App.state = next;
      if (App.mode === 'online' && App.mySeat === 0 && App.session) {
        App.session.state = next;
      }
      renderBoard(false);
      updateHud();
      App.busy = false;
      if (App.mode === 'online' && App.mySeat === 0 && App.session) App.session.broadcast();
      if (next.phase === 'over') {
        finishGame();
        return;
      }
      if (App.mode === 'ai') startAiTurn();
      else updateHud();
    });
  }

  function startAiTurn() {
    if (!App.state || App.state.phase !== 'play' || App.state.current !== 1) return;
    App.busy = true;
    updateHud();
    clearTimeout(App.thinkingTimer);
    App.thinkingTimer = setTimeout(() => {
      const move = AI.choose(App.state, App.state.difficulty, Math.random);
      if (!move) return;
      const before = App.state;
      const next = Engine.applyMove(before, move.row, move.index);
      sound.play('place');
      animateRemoval(before, move.row, move.index, () => {
        App.state = next;
        renderBoard(false);
        updateHud();
        if (next.phase === 'over') finishGame();
        else {
          App.busy = false;
          updateHud();
          focusFirstStone();
        }
      });
    }, AI.thinkDelay(App.state.difficulty) + Math.random() * 180);
  }

  function finishGame() {
    if (!App.state || App.state.phase !== 'over' || App.finished) return;
    App.finished = true;
    App.busy = false;
    clearTimers();
    const result = App.mySeat === App.state.winner ? 'win' : 'loss';
    const duration = Math.max(0, Date.now() - App.gameStartedAt);
    const recorded = recordGame(result, duration);
    renderEnd(result, duration, recorded);
    sound.play(result === 'win' ? 'win' : 'lose');
  }

  function renderEnd(result, duration, recorded) {
    const panel = document.querySelector('#screen-end .panel');
    if (panel) panel.classList.toggle('win', result === 'win');
    panel.classList.toggle('lose', result === 'loss');
    $('end-title').textContent = result === 'win' ? 'YOU WIN' : 'YOU LOSE';
    $('end-kicker').textContent = App.mode === 'online' ? 'Online match complete' : 'Match complete';
    let subtitle;
    if (result === 'win') subtitle = 'You took the final stone.';
    else subtitle = App.mode === 'online' ? 'Your opponent took the final stone.' : 'The AI took the final stone.';
    if (recorded.unlockedMaster) subtitle += ' Master unlocked.';
    $('end-subtitle').textContent = subtitle;

    const st = App.state;
    $('end-stats').innerHTML = '';
    const items = [
      ['Result', result === 'win' ? 'Win' : 'Loss'],
      ['Moves', String(st ? st.moveCount : 0)],
      ['Time', fmtDuration(duration)],
      [App.mode === 'online' ? 'Opponent' : 'Difficulty', App.mode === 'online' ? 'Online' : (DIFFICULTY_LABEL[App.difficulty] || '')]
    ];
    items.forEach(([label, value]) => {
      const wrap = document.createElement('div');
      wrap.className = 'end-stat';
      const k = document.createElement('span');
      k.textContent = label;
      const v = document.createElement('strong');
      v.textContent = value;
      wrap.appendChild(k);
      wrap.appendChild(v);
      $('end-stats').appendChild(wrap);
    });

    showScreen('end');
    const again = $('btn-play-again');
    if (again) again.focus();

    recorded.fresh.slice(0, 3).forEach((a) => {
      setTimeout(() => toast('Achievement unlocked: ' + a.name, 'success'), 250);
    });
    if (recorded.fresh.length > 3) {
      setTimeout(() => toast('And ' + (recorded.fresh.length - 3) + ' more achievement' + (recorded.fresh.length - 3 === 1 ? '' : 's') + '.'), 900);
    }
    if (recorded.unlockedMaster) {
      setTimeout(() => toast('Master unlocked — five Hard victories.', 'success'), 600);
    }
  }

  /* ---------------------------------------------------------------- history */

  function renderHistory() {
    const s = App.save;
    $('stat-games').textContent = String(s.gamesPlayed);
    $('stat-wins').textContent = String(s.wins);
    $('stat-losses').textContent = String(s.losses);
    $('stat-winrate').textContent = s.gamesPlayed ? Math.round((s.wins / s.gamesPlayed) * 100) + '%' : '—';
    $('stat-hard-wins').textContent = String(s.hardWins);
    $('stat-streak').textContent = String(s.longestWinStreak);
    $('stat-online').textContent = String(s.multiplayer.games);

    const body = $('diff-table-body');
    body.innerHTML = '';
    const rows = [
      ['Easy', s.difficultyStats.easy],
      ['Medium', s.difficultyStats.medium],
      ['Hard', s.difficultyStats.hard]
    ];
    if (s.masterUnlocked) rows.push(['Master', s.difficultyStats.master]);
    rows.forEach(([label, d]) => {
      const tr = document.createElement('tr');
      [label, String(d.wins), String(d.losses)].forEach((v, i) => {
        const td = document.createElement('td');
        td.textContent = v;
        if (i === 0) td.scope = 'row';
        tr.appendChild(td);
      });
      body.appendChild(tr);
    });

    const recent = $('recent-list');
    recent.innerHTML = '';
    if (!s.recentGames.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.style.margin = '0';
      empty.textContent = 'No completed games yet.';
      recent.appendChild(empty);
    } else {
      s.recentGames.slice(0, 12).forEach((g) => {
        const row = document.createElement('div');
        row.className = 'recent-item ' + (g.result === 'win' ? 'win' : 'lose');
        const left = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'recent-meta';
        title.textContent = (g.mode === 'online' ? 'Online' : (DIFFICULTY_LABEL[g.difficulty] || g.difficulty)) + ' · ' + fmtDate(g.at);
        const result = document.createElement('div');
        result.className = 'recent-result';
        result.textContent = g.result === 'win' ? 'WIN' : 'LOSS';
        left.appendChild(title);
        left.appendChild(result);
        const right = document.createElement('div');
        right.className = 'recent-meta';
        right.textContent = g.moves + ' moves · ' + fmtDuration(g.durationMs);
        row.appendChild(left);
        row.appendChild(right);
        recent.appendChild(row);
      });
    }

    const list = $('achievement-list');
    list.innerHTML = '';
    const unlocked = Object.keys(s.achievements).length;
    $('achievement-count').textContent = unlocked + ' / ' + ACHIEVEMENTS.length;
    ACHIEVEMENTS.forEach((a) => {
      const isUnlocked = !!s.achievements[a.id];
      const item = document.createElement('div');
      item.className = 'achievement' + (isUnlocked ? ' unlocked' : '');
      const icon = document.createElement('span');
      icon.className = 'ach-icon';
      icon.textContent = isUnlocked ? a.icon : '·';
      const bodyEl = document.createElement('div');
      const name = document.createElement('div');
      name.className = 'ach-name';
      name.textContent = a.name;
      const desc = document.createElement('div');
      desc.className = 'ach-desc';
      desc.textContent = isUnlocked ? a.desc : 'Locked';
      bodyEl.appendChild(name);
      bodyEl.appendChild(desc);
      item.appendChild(icon);
      item.appendChild(bodyEl);
      list.appendChild(item);
    });
  }

  /* ------------------------------------------------------------------ online */

  function resetOnlineUi() {
    const menu = $('online-menu');
    const room = $('online-room');
    const error = $('online-error');
    if (menu) menu.hidden = false;
    if (room) room.hidden = true;
    if (error) { error.hidden = true; error.textContent = ''; }
    const code = $('join-code');
    if (code) code.value = '';
    $('room-code').textContent = '----';
    $('room-link').textContent = '';
    $('room-state').textContent = 'Waiting for a player…';
  }

  function showOnlineError(message) {
    const el = $('online-error');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
  }

  function clearOnlineError() {
    const el = $('online-error');
    if (el) { el.hidden = true; el.textContent = ''; }
  }

  function startOnlineCreate(code) {
    if (!window.Peer) {
      showOnlineError('The WebRTC peer client failed to load. Check the connection and reload.');
      return;
    }
    if (App.session) { try { App.session.close(); } catch (e) { /* ignore */ } App.session = null; }
    clearOnlineError();
    const session = new Online.OnlineGame({
      role: 'host',
      name: 'Host',
      onState: (state) => onRemoteState(state),
      onEvent: handleOnlineEvent
    });
    App.session = session;
    App.mode = 'online';
    App.mySeat = 0;
    session.create(code || undefined);
  }

  function startOnlineJoin(code) {
    if (!window.Peer) {
      showOnlineError('The WebRTC peer client failed to load. Check the connection and reload.');
      return;
    }
    if (App.session) { try { App.session.close(); } catch (e) { /* ignore */ } App.session = null; }
    clearOnlineError();
    const session = new Online.OnlineGame({
      role: 'guest',
      name: 'Guest',
      onState: (state) => onRemoteState(state),
      onEvent: handleOnlineEvent
    });
    App.session = session;
    App.mode = 'online';
    App.mySeat = 1;
    session.join(code);
  }

  function handleOnlineEvent(ev) {
    if (!ev) return;
    if (ev.type === 'created') {
      $('online-menu').hidden = true;
      $('online-room').hidden = false;
      $('room-code').textContent = ev.code;
      $('room-link').textContent = ev.link;
      $('room-state').textContent = 'Waiting for a player…';
      return;
    }
    if (ev.type === 'joined') {
      $('room-state').textContent = 'Connecting…';
      return;
    }
    if (ev.type === 'start') {
      $('room-state').textContent = 'Opponent joined — best of luck.';
      toast('Opponent joined the room.', 'success');
      return;
    }
    if (ev.type === 'peer-left') {
      toast('Opponent left the match.', 'error');
      if (App.state && App.state.phase === 'play') {
        // Keep the board readable; the remaining player can leave.
        setTurn('Opponent left');
      }
      return;
    }
    if (ev.type === 'error') {
      showOnlineError(ev.message || 'Connection error.');
      toast(ev.message || 'Connection error.', 'error');
      if (App.state && App.state.phase === 'play') {
        // A network failure is not a result; leave the match screen clean.
      }
      return;
    }
  }

  function onRemoteState(state) {
    if (!state) return;
    const wasNotPlaying = !App.state || App.state.phase !== 'play';
    if (wasNotPlaying) App.gameStartedAt = state.startedAt || Date.now();
    App.state = state;
    App.mode = 'online';
    App.difficulty = 'online';
    App.mySeat = App.session ? App.session.seat : 0;
    App.busy = false;
    App.finished = false;
    if (state.phase === 'over') {
      if (!App.finished) finishGame();
      return;
    }
    showScreen('game');
    renderBoard(false);
    updateHud();
    if (canAct()) setTimeout(focusFirstStone, 30);
  }

  function leaveOnline() {
    if (App.session) {
      try { App.session.leave(); } catch (e) { /* ignore */ }
      App.session = null;
    }
    App.state = null;
    App.mode = null;
    App.busy = false;
    App.finished = false;
    showScreen('online');
    resetOnlineUi();
  }

  /* ---------------------------------------------------------------- actions */

  function newAiMatch() {
    if (!App.difficulty) return;
    startAiGame(App.difficulty);
  }

  function onPlayAgain() {
    if (App.mode === 'online') {
      if (App.session) App.session.rematch();
      return;
    }
    newAiMatch();
  }

  function resetProgress() {
    App.save = defaultSave();
    saveNow();
    renderHistory();
    updateHomeSummary();
    toast('Progress reset.', 'success');
  }

  function confirmAction(title, body, onOk, okLabel) {
    $('confirm-title').textContent = title;
    $('confirm-body').textContent = body;
    $('confirm-ok').textContent = okLabel || 'Confirm';
    App.confirmCallback = onOk;
    $('confirm-dialog').hidden = false;
    $('confirm-cancel').focus();
  }

  function closeConfirm() {
    $('confirm-dialog').hidden = true;
    App.confirmCallback = null;
  }

  /* ---------------------------------------------------------------- events */

  function bindEvents() {
    $('btn-start').addEventListener('click', () => {
      sound.play('click');
      renderDifficultyCards();
      showScreen('difficulty');
    });
    $('btn-online').addEventListener('click', () => {
      sound.play('click');
      showScreen('online');
    });
    $('btn-history').addEventListener('click', () => {
      sound.play('click');
      showScreen('history');
    });
    $('btn-howto').addEventListener('click', () => {
      sound.play('click');
      $('howto').hidden = false;
      const close = document.querySelector('#howto .modal-close');
      if (close) close.focus();
    });
    $('btn-theme').addEventListener('click', () => { sound.play('click'); toggleTheme(); });
    $('btn-game-theme').addEventListener('click', () => { sound.play('click'); toggleTheme(); });
    $('btn-sound').addEventListener('click', () => { sound.play('click'); toggleSound(); });
    $('btn-game-sound').addEventListener('click', () => { sound.play('click'); toggleSound(); });

    document.querySelectorAll('[data-goto]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.play('click');
        const target = btn.dataset.goto;
        if (target === 'home') goHome();
        else if (target === 'difficulty') { renderDifficultyCards(); showScreen('difficulty'); }
        else if (target === 'history') showScreen('history');
      });
    });

    $('btn-game-menu').addEventListener('click', () => {
      if (App.state && App.state.phase === 'play' && !App.finished) {
        confirmAction('Abandon this match?', 'The game will not be recorded.', () => {
          clearTimers();
          if (App.session) { try { App.session.leave(); } catch (e) { /* ignore */ } App.session = null; }
          App.state = null; App.busy = false; App.finished = false; App.mode = null;
          showScreen('home');
        }, 'Abandon');
      } else {
        goHome();
      }
    });

    $('btn-end-menu').addEventListener('click', () => { sound.play('click'); goHome(); });
    $('btn-end-history').addEventListener('click', () => { sound.play('click'); showScreen('history'); });
    $('btn-play-again').addEventListener('click', () => { sound.play('click'); onPlayAgain(); });
    $('btn-reset-progress').addEventListener('click', () => {
      confirmAction('Reset progress?', 'This clears every game, achievement and setting stored on this device. It cannot be undone.', resetProgress, 'Reset');
    });
    $('confirm-cancel').addEventListener('click', closeConfirm);
    $('confirm-ok').addEventListener('click', () => {
      const cb = App.confirmCallback;
      closeConfirm();
      if (cb) cb();
    });
    document.querySelectorAll('[data-close-modal]').forEach((el) => {
      el.addEventListener('click', () => { $('howto').hidden = true; $('confirm-dialog').hidden = true; });
    });

    $('board').addEventListener('click', (e) => {
      const stone = e.target.closest('.stone');
      if (!stone) return;
      sound.play('click');
      onBoardClick(Number(stone.dataset.row), Number(stone.dataset.index));
    });

    const board = $('board');
    board.addEventListener('pointerover', (e) => {
      const stone = e.target.closest('.stone');
      if (stone) previewStone(stone);
    });
    board.addEventListener('pointerout', (e) => {
      const stone = e.target.closest('.stone');
      if (stone && !stone.contains(e.relatedTarget)) clearPreview();
    });
    board.addEventListener('focusin', (e) => {
      const stone = e.target.closest('.stone');
      if (stone) previewStone(stone);
    });
    board.addEventListener('focusout', (e) => {
      const stone = e.target.closest('.stone');
      if (stone && !stone.contains(e.relatedTarget)) clearPreview();
    });

    board.addEventListener('keydown', (e) => {
      const stone = e.target.closest('.stone');
      if (!stone) return;
      const rows = App.state ? App.state.rows : [];
      const row = Number(stone.dataset.row);
      const index = Number(stone.dataset.index);
      let nextRow = row;
      let nextIndex = index;
      if (e.key === 'ArrowRight') nextIndex = index + 1;
      else if (e.key === 'ArrowLeft') nextIndex = index - 1;
      else if (e.key === 'ArrowDown') nextRow = row + 1;
      else if (e.key === 'ArrowUp') nextRow = row - 1;
      else if (e.key === 'Home') nextIndex = 0;
      else if (e.key === 'End') nextIndex = (rows[row] || 1) - 1;
      else return;
      e.preventDefault();
      if (nextRow < 0 || nextRow >= rows.length) return;
      const rowLen = rows[nextRow] | 0;
      if (rowLen <= 0) return;
      nextIndex = clamp(nextIndex, 0, rowLen - 1);
      const target = board.querySelector('.stone[data-row="' + nextRow + '"][data-index="' + nextIndex + '"]');
      if (target) target.focus();
    });

    $('btn-create-room').addEventListener('click', () => { sound.play('click'); startOnlineCreate(); });
    $('join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      sound.play('click');
      const code = $('join-code').value.trim().toUpperCase();
      if (code.length !== 4) {
        showOnlineError('Enter the four-letter room code.');
        return;
      }
      clearOnlineError();
      startOnlineJoin(code);
    });
    $('btn-leave-room').addEventListener('click', () => { sound.play('click'); leaveOnline(); });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('howto').hidden) $('howto').hidden = true;
        if (!$('confirm-dialog').hidden) closeConfirm();
      }
    });

    // Restore a previously opted-in audio session on the first gesture without
    // auto-playing anything before the user has touched the page.
    const firstGesture = () => {
      if (App.prefs.sound) {
        sound.setEnabled(true).then((ok) => {
          if (ok && App.prefs.music) sound.setMusicEnabled(true);
        });
      }
      document.removeEventListener('pointerdown', firstGesture);
    };
    document.addEventListener('pointerdown', firstGesture, { once: false });

    window.addEventListener('pagehide', () => {
      if (App.session) { try { App.session.close(); } catch (e) { /* ignore */ } }
    });
  }

  /* ------------------------------------------------------------------- init */

  function init() {
    App.prefs = loadPrefs();
    App.save = loadSave();
    applyTheme(App.prefs.theme);
    updateSoundLabels();
    bindEvents();

    // The Master card is added to the difficulty grid only after the fifth
    // Hard win. It is not present in the DOM (and not mentioned) before then.
    if (App.save.masterUnlocked) {
      // renderDifficultyCards runs when the screen is shown.
    }

    window.__APP_ERRORS = errors;
    window.addEventListener('error', (e) => {
      if (e && e.message) errors.push(String(e.message));
    });

    const params = new URLSearchParams(window.location.search);
    if (params.get('join')) {
      showScreen('online');
      const code = params.get('join').toUpperCase();
      const input = $('join-code');
      if (input) input.value = code;
      $('room-state').textContent = 'Joining room…';
      startOnlineJoin(code);
    } else if (params.get('host')) {
      showScreen('online');
      startOnlineCreate(params.get('host'));
    }

    // Expose a compact test/debug handle (also useful for UAT).
    window.__STONES = {
      Engine: Engine,
      AI: AI,
      sound: sound,
      get state() { return App.state; },
      get mode() { return App.mode; },
      get difficulty() { return App.difficulty; },
      get mySeat() { return App.mySeat; },
      get sessionSeat() { return App.session ? App.session.seat : null; },
      get busy() { return App.busy; },
      get finished() { return App.finished; },
      get errors() { return errors; },
      get save() { return App.save; },
      startAiGame: startAiGame,
      startOnlineCreate: startOnlineCreate,
      startOnlineJoin: startOnlineJoin,
      showScreen: showScreen,
      renderBoard: renderBoard,
      updateHud: updateHud,
      finishGame: finishGame
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();