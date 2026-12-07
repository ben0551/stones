# Stones

A turn-based Nim puzzle. Rows of stones, one move per turn, and the
player who takes the last stone wins. Beat Easy, Medium and Hard; earn Master
after five Hard victories.

No build step, no server, no accounts. Static HTML/CSS/JavaScript with
`localStorage` progress. Published on GitHub Pages.

## Play

**Playable URL:** https://ben0551.github.io/stones/

Local:

```bash
cd stones
python3 -m http.server 8080
# open http://localhost:8080
```

Opening `index.html` directly also works in current browsers; the local server
is the reliable path for the online mode's origin handling.

## Rules

- The board has 3–5 rows, each with 2–9 stones.
- On your turn, click a stone. That stone and every stone to its right in that
  row are removed.
- You always move first; the AI moves next.
- The player who removes the final stone wins. The other player loses.
- Hover or focus a stone to preview exactly which stones will disappear.
- Keyboard: Tab to a stone, arrow keys to move between stones, Enter/Space to
  take it. Touch works with a tap.

## Difficulty

| Difficulty | Behaviour |
| --- | --- |
| Easy | Uniformly random legal move. |
| Medium | 30% best, 40% average, 30% random. |
| Hard | 70% best move; 30% the strongest available mistake (the spec's "occasionally sub-optimal"). |
| Master | Exact normal-Nim solver; never a deliberate mistake. |

Master does not appear on the difficulty screen until you have won five Hard
matches. It is not mentioned, hinted or hidden as a button before then.

Achievements include first win, win streaks, ten and twenty-five wins, three
Hard wins, five Easy wins, a comeback, a sub-minute win, five Hard losses, one
win on each of Easy/Medium/Hard, and three Master losses. There are also speed
achievements — The Flash (win in under five seconds) and Reverse Flash (lose in
under five seconds) — a losing-streak chain (three, five and ten straight
losses), a climb back after four losses, blowing it after five wins, and
volume/depth milestones (50 games, ten Hard wins, ten Medium wins, a Master
win, every difficulty, ten online games). They are listed on the History
screen.

## Online

Two humans, one browser hosts and one joins with a four-letter code. The host's
browser owns the engine and broadcasts state; the guest sends intents only.
This is the same pattern used by the Boxes project (PeerJS WebRTC, vendored
client, namespaced peer ids, `?join=CODE` / `?host=CODE` links). No account or
server is involved; the public PeerJS broker is used for signalling.

Online results are recorded separately from the AI difficulties in the History
screen ("Online games") and in the overall totals.

## Data

All progress is local:

- `stones.save.v1` — games, wins/losses, per-difficulty records, Hard wins,
  Master unlock, streaks, achievements, recent games and recently seen boards.
- `stones.prefs.v1` — theme and audio preferences.

The save is sanitised on load (numbers, known keys, valid difficulty rows). A
corrupt or old save falls back to defaults rather than breaking the UI.
Board generation avoids every layout seen in the current save (the full space
is 37,376 boards).

## Project layout

```
index.html          screens and markup
style.css           theme, layout, stone and animation styles
engine.js           pure rules: generation, moves, normal solver, serialization
ai.js               Easy/Medium/Hard/Master policies
audio.js            Web Audio sound effects and procedural music
online.js           PeerJS host/guest session
stats.js            record keeping, streaks and achievement rules
ui.js               screens, input, save data, online handoff
vendor/peerjs.min.js
tests/engine.test.js
tests/achievements.test.js
tools/sim.js        headless balance sim
```

## Development

```bash
npm test            # 23 engine/AI tests + 21 achievement tests
node tools/sim.js --games 300 --seed 7
```

The sim prints a measured win-rate table for each AI against a random and an
optimal opponent. Treat those numbers as the current balance, not as a spec
guarantee.

## QA notes

Verified in a real browser: menu/difficulty flow, win and loss recording,
Master unlock after five Hard wins (and persistence after reload), light/dark
persistence, keyboard and hover preview, stable stone positions after removals
(rows no longer re-center and shift the remaining stones), mobile 390×844
layout, full online host/guest games with move sync and per-player result
recording, and the engine/AI test suite. Headless Chrome has no audio device,
so the AudioContext stays suspended there; the toggle and scheduler run, but
audible output should be confirmed on a normal browser. Online uses the public
PeerJS broker, so the first connection can be slower or fail under a restrictive
network; the UI shows an error rather than hanging silently.