# Handover

Written 2026-12-22. `README.md` says what Skrapheim is and how to run it. `CLAUDE.md` has the standing instructions and how each part works, so this file only covers where things stand.

This repository is public. Write everything in it for strangers to read.

## Where things stand

The 3D base builder, the first person view, the step by step player and the chat all work. New since the last handover:

- **Builds saved in the game can be imported** with `tools/import-rust-build.mjs`. Rust's own `copybuilding <name>` console command writes the file, on servers that allow it. Tried on one save of 1,105 entries: all were recognised, all 952 building pieces connect and stand, and every door hangs in its frame.

**Next step:** import shared base designs by other players this way, study how they work and compare them with our own. Whether the game lets you copy a build that isn't yours is not known.

## Known problems

- The 3D views in both topics are broken: their builds (`starter-2x1`, `stability-overhang`, `stability-repair`) are not in the repository, because `models/` is ignored. `node tools/check-rules.mjs --write` needs `starter-2x1` too. **Suggested next step:** restore them in a tracked folder for topic builds, apart from personal saves and out of the load list. Not decided yet.
- Imported builds: ramps, lockers and fence gates are purple stand-ins, with guessed sizes and directions. Vending machines, SAM sites and other pieces the importer does not know are skipped and counted. Shotgun traps hung upside down are drawn upright. In the build tried, five large boxes are reported as overlapping vertical embrasures; it is not known whether our collision rule is wrong.
- Turrets and shotgun traps are only drawn. They don't shoot, and their range is not shown.
- Two square roofs that cross at an outer corner are not joined.
- Not tested: real fullscreen, and the frame rate on an ordinary player's PC. On foot, opening and climbing were tried in the browser only with the square sheet metal hatch; the others were checked in pictures and by `tools/check-walk.mjs`.

## Not confirmed in the game

- Ladder climbing: the speed and the controls are estimates.
- How near a deployable must be before Shift snaps it. 60 cm is an estimate.
- Why the tool cupboard only turns 180 degrees. The game's file says 90; the 180 comes from playing.
- Which way walls, roofs and stairs face when placed on foot.
- Whether explosives do more damage to a wall's soft side. Guides disagree; see `tests/soft-side-explosives.json`.
- The upkeep steps at 15, 50 and 125 blocks on PC. (Extra upkeep for groups is settled: [Facepunch](https://rust.facepunch.com/news/breach-and-clear) says none for the first 4 players, 2% each for the next 6 and 4% each after that.)

## Ideas not started

- The workbench and garage doors in the Tab menu; the normal view already has them
- Four building plan pieces that are still missing: steps, ramp and both spiral stairs
- Showing what a turret covers
- Slopes and uneven ground
- Topics on doors and raid costs, electricity, and maps

## Checks

Run these after changing the building or walking code:

```
node tools/check-rules.mjs
node tools/check-walk.mjs
node tools/check-walk.mjs --simple
```

The browser tests used during development were temporary and are not in the repository. `CLAUDE.md` has a warning to read before writing new ones.

## Before every push

- `data/`, `models/`, `public/game-assets/`, `CLAUDE.local.md` and `.claude/` must stay ignored. Personal notes belong in `CLAUDE.local.md`.
- No real names, email addresses, access tokens, chat messages or paths with a Windows username.
- No artwork or models from the game. Screenshots of the page contain them too.
