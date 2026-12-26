# Dflect Everywhere

A daily one-thumb parry-timing game. One foe, ten rounds of four strikes, one tap
per strike, scored by millisecond offset from impact. A run lasts at least two
minutes. Same encounter for everyone on a given local date, and no two dates fight
alike: each day has an omen, a favoured move, and a guardian that turns halfway.

The player-facing name lives in `GAME_NAME` (`src/game/config.ts`). Seeds, storage keys
and the repo keep the old `deflect` id on purpose, so renaming never resets streaks or
changes anyone's encounter.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
npm run lint
npm run typecheck
npm test
npm run build
npm run art        # art-src/*.png -> public/guardians/*.webp (see public/guardians/README.md)
```

Set `NEXT_PUBLIC_SITE_URL` in production so Open Graph URLs resolve (on Vercel it
falls back to the project's production URL).

## Tuning

| What                                              | Where                    |
| ------------------------------------------------- | ------------------------ |
| Boss hold/swing ranges, per-round feint and stall chance | `src/game/bosses.ts` |
| Boss art placement, eye anchors, motion, accents  | `src/game/bosses.ts` (`art`) |
| Launch date, score windows, blade angles          | `src/game/config.ts`     |
| Grade thresholds, banner wording, emoji cut-offs  | `src/game/scoring.ts`    |
| Fair-read rules and the date all new rules begin  | `src/game/rules.ts`      |
| Strikes per round, pace, and when the Deathblow comes | `src/game/shape.ts`  |
| The first-time warm-up                            | `src/game/spar.ts`       |
| Moves, omens, signature odds, move motifs          | `src/game/moves.ts`      |
| Stagger gains, round recovery, Deathblow rhythm and window | `src/game/stagger.ts` |
| Each boss's movesets, phase-two line and eye, between-round beat | `src/game/bosses.ts` |
| Between-round beats, arena marks, omen sky, phase-two turn | `src/game/arena.ts` |

## Two fights, one date between them

A date someone may have played never changes under them. Everything that alters a fight
switches on together at `NEW_RULES_FROM` (1 Jan 2027), read from the seed; practice
follows the date it is played on. A test holds a fingerprint of every encounter before it.

|                    | Until 31 Dec 2026 (`FIRST_SHAPE`) | From 1 Jan 2027 (`FULL_SHAPE`) |
| ------------------ | --------------------------------- | ------------------------------ |
| Strikes per round  | 3                                 | 4                              |
| Between two blows  | at least 3.6 s, start to start    | 1.1 s after the last lands     |
| Deathblow          | when the meter fills, mid-fight   | after the last blow            |
| Moves              | nine                              | eleven (The Echo, Quick Grave) |

Once January has begun nobody can be dealt a `FIRST_SHAPE` day, and that branch can go.

## Fair reads

From `NEW_RULES_FROM`: no swing is shorter than
`READ_SWING_MS`, a stall always leaves `STALL_TAIL_MS` after it lets go, so waiting for the
blade to move again (what the warm-up teaches) is on time, and every hang
in one night lasts the same beat, so the first teaches the rest. Under the Thin Veil even an
honest guardian lies now and then. Each guardian also has its own `now` ranges in
`bosses.ts`: scores and Deathblow odds fall steadily from Monday to Sunday.

On every date the blade's edge catches the light when a real swing begins (and when a
stall lets go), and never on a feint. The guardian's body still gives nothing away.

## Holding, waiting and coming back

- A tap while the blade is still going up spends nothing.
- A tap up to `LATE_ANSWER_MS` after impact scores nothing but is told how late it was.
- Pausing, a call or a hidden tab voids the strike in flight, but a blade that has
  already landed counts: holding the fight never takes a miss back. After `FREE_VOIDS`
  pauses mid-blow in one fight, the next one counts as unanswered; a call or a hidden tab
  never does. A voided lie comes back as a lie only half the time, until the fight has been
  stepped out of `FREE_VOIDS` times by any door (pause, hidden tab, reload): then it always does.
- A fight that lost only its Deathblow (the phone died) counts once its day is over.
- After a hidden tab, a turned phone or `IDLE_STRIKES` unanswered blows, the fight waits
  for a tap before it goes on. The browser's back gesture asks before leaving.
- A fight begun before midnight can be finished until 3 AM and counts for its own date.
- The blade is drawn `DISPLAY_LEAD_FRAMES` ahead and swing sounds start early by the
  output delay the browser reports, so what is seen and heard matches what is judged.

## Stagger and the Deathblow

Good deflects fill the guardian's stagger meter (True +12, Clean +8, Glancing +3,
Grazed -3, a miss -12), and after every round it catches its breath and takes back a
half of whatever is there, and the last round weighs half as much again. So the meter follows the last few rounds: nothing banked
early wins the fight, and a perfect last round wins it from nothing. After the last blow the meter
is weighed once. At `STAGGER_MARK` (60, the two notches on the bar) or more, the guardian
slumps, three heartbeats count down (500 ms apart) while a ring closes on the guard line,
and one tap on the third beat (within 90 ms) lands the Deathblow. One slip is forgiven: a
miss on the first mark gets one retry a beat later, a second miss fails it, and holding
or leaving the fight does not bring the slip back.

It never changes the score; it is the climax, a lifetime count in Records, and the last
mark on the share row (⚔️ landed, 💨 missed). The meter is a pure function of the results,
so a resumed run rebuilds it exactly, and a run is not finished while a Deathblow is owed.

## Share

One emoji per round (that round's average, strike cut-offs), so a run is one row of
ten, then the Deathblow mark and the day's omen in the header:

```
Dflect Everywhere #12 · A (88) · Blood Moon
vs Mother Marrow, the daily sword duel. 🟡 is a perfect round.
🟡🟢🟢🟠🟢🟡🟢🟢🟡🟢 ⚔️
Avg 41ms off, leaning early
```

## Why every day feels different

- **Moves.** Each round is one named attack string (Measured Cuts, The Quickening,
  The Lull, Heavy Hand...). A move is a rhythm shape over the boss's own hold and swing
  ranges, plus jitter: learnable (a Lull always waits before its last blow), never exact.
  A move with a tell always puts its feint or stall in the same slot. The banner between
  rounds names the next move, and a short motif plays it: one mallet note per strike in
  the guardian's own key, gaps following the move's hold shape, pitch its swing speed.
  The motif is built from the move's public shape, never a strike's real timing.
- **Signature.** Each day the guardian favours one move: forced once per phase, then
  `SIGNATURE_CHANCE` per round. Shown on the title screen.
- **Omen.** One per date, shared by every guardian: Clear Night, Blood Moon (faster
  swings), Long Night (longer waits), Thin Veil (more lies), Steady Hand (clean rhythm),
  Ashfall (frayed rhythm). Tints the arena and is added to the share text.
- **Almanac.** From `NEW_RULES_FROM` omens and favourites are dealt from shuffled decks
  (`src/game/almanac.ts`), not rolled: no omen two nights running, and a guardian shows
  every favourite before it repeats one. A night has the favourite and three other moves,
  picked last from those of the week before, so two weeks running share about a fifth.
- **Phase two.** From `PHASE_TWO_ROUND` (round 6 of 10) the guardian uses a harder
  moveset, swings `PHASE_TWO_SWING` faster and lies `PHASE_TWO_DECEIT` more. The break
  before it is `PHASE_SHIFT_MS` longer for the turn: the arena dims, the eyes change
  colour, the guardian's line appears.
- **Between-round beats.** After every round the guardian plays a short beat and leaves
  a mark that stays for the rest of the fight: the Toll Keeper drops a coin on a growing
  pile, briar creeps in for the Knight, a star appears and dusk deepens for Vesper, a
  votive is lit for the Twins, Oswin's bell tolls and one more soul drifts in, a pale root
  climbs for Mother Marrow, and a candle in the Unlit King's crown catches and dies as
  the dark closes in. Beats run inside the round break and never read strike timing
  (unit tested, like the living portraits).

Pacing (`src/game/config.ts`; per-fight numbers are in `shape.ts`):

| Constant                | Default | Meaning                                                         |
| ----------------------- | ------- | --------------------------------------------------------------- |
| `ROUNDS_PER_RUN`        | 10      | Rounds per run                                                  |
| `INTRO_MS` / `OUTRO_MS` | 3000 / 2000 | Guardian reveal; pause after the last strike                |
| `PHASE_SHIFT_MS`        | 1800    | Extra beat before phase two                                     |
| `TARGET_RUN_MS`         | 120000  | No fight is shorter. `roundPad` shares out missing seconds between rounds, never inside one |
| `WARMUP_ROUNDS`         | 1       | No feints or stalls in the first round                          |
| `MAX_DECEPTIVE_PER_ROUND` | 1     | A feint or a stall, never both in one strike                    |
| `STALL_DURATION_MS`     | 260-420 | How long the blade hangs mid-swing (first fights)               |
| `STALL_AT_FRACTION`     | 0.45-0.7 | Where in the swing travel it hangs                             |

**Feint** (a twitch during the hold) and **stall** (the blade hangs mid-swing, then
snaps through, as in Souls games) are planned per round, so deception is spread
across the whole run. The answer is still fixed when each strike begins.

## Debug

- `?debug=1` shows phase, hold, swing, feint, stall, impact time and raw offset during an
  encounter, plus a date picker and "reset this day" on the title screen.
- `?debug=1&date=YYYY-MM-DD` plays another day (handy for seeing each guardian, omen and
  move mix). Override runs are saved under their
  own date but never touch stats or streaks.
- `?debug=1&art=off` forces the procedural silhouettes. `?debug=1&eyes=1` draws
  crosshairs at the guardian eye anchors.

## Layout

- `src/game/` pure logic (`prng`, `daily`, `moves`, `generator`, `pacing`, `scoring`, `stats`,
  `share`, `shareClient`, `copy`, the pose math in `living`) plus the browser-facing
  pieces (`engine`, `scene`, `arena`, `living` portrait, `audio`, `storage`, `shareImage`).
- `src/components/` React screens. The encounter is a single Canvas 2D element.
- `src/game/__tests__/` Vitest unit tests for the pure logic.
- `public/guardians/` optimized guardian art. Sources live in the gitignored `art-src/`.

## Living portraits

Each guardian image is subtly alive: it breathes, sways, ripples at the hem, blinks and
flinches when a blow lands. It is procedural (canvas slices), not video, so the eye glow
stays attached to the sockets and reacts to the fight. **The idle animation never reads
strike timing** (the pose functions take no strike state), so the boss's body language
cannot be used to time a strike. Reduced-motion users get static art. See
`src/game/living.ts`.
