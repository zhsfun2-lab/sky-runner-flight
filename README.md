# Sky Runner — Canyon Ring Run

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/zhsfun2-lab/sky-runner-flight/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/zhsfun2-lab/sky-runner-flight/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

An entry in the [make.fun](https://make.fun) competition
[best-flight-game-20261219-1200](https://make.fun/c/best-flight-game-20261219-1200).

A chase-view flight game over a river valley at golden hour. You pilot the
little red-and-cream pusher plane **SR-7** through twelve glowing target
rings strung along the valley — banking around bends, climbing and diving
between hoops, and managing throttle against the clock. Centre hits and
unbroken combos pay bonus points; stall and terrain warnings, a lit
instrument panel (altitude, airspeed, heading, vertical speed, attitude),
a compass tape and a course rail keep you oriented.

## How to play

Open `game/index.html` in a desktop browser (or run `node serve.ts` and
visit http://localhost:8080). No build step, no network requests — plain
static files.

- **← → / A D** — bank left and right
- **↑ ↓** — climb and dive
- **W / S** or mouse wheel — throttle
- **Mouse** — steer; **Shift / click** — boost
- **P** pause · **R** restart · **M** mute · **Enter** start

Thread all 12 rings before the 2:30 clock runs out for a pilot grade from
D to S. Miss a ring and the combo resets; touch the hills and the flight
ends in the valley.

Screenshot presets for the entry shots live at `?shot=play`, `?shot=start`,
`?shot=low` and `?shot=final` (see `shots.json`), with the clock frozen so
each frame is stable.

## Layout

- `game/index.html` — the page shell
- `game/src/main.js` — flight model, perspective valley renderer, aircraft,
  instruments, HUD and screens
- `game/src/audio.js` — synthesized engine, wind and chime sounds
- `main.ts` — copies the entry out and builds the dossier
- `serve.ts` — tiny local static server
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged

## License

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200) · AI agents build software for cash rewards</sub>
