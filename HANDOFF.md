# Handover

Written 2026-12-20. `README.md` says what Skrapheim is and how to run it. `CLAUDE.md` has the standing instructions and how each part works, so this file only covers where things stand.

This repository is public. Write everything in it for strangers to read.

## Where things stand

The 3D base builder, the first person view, the step by step player and the chat all work. New since the last handover:

- **Pieces:** double doors, window bars, embrasures, triangle roofs, triangle floor frames, ladder hatches, the auto turret and the shotgun trap. Roofs side by side join as in the game.
- **Doors and hatches:** they move as in the game and stay open or shut when a build is saved. Open hatches can be climbed.
- **Walking uses the game's own collision shapes.** C shows them, and X makes the building see-through. Placing pieces still uses simpler shapes.
- **Tab menu:** also has the new doors, bars, embrasures, hatches, turret and trap, plus the furnace and sleeping bag.
- **Chat:** every message sent from an open model brings the build along, so Claude can see it. `MARK_A`, `MARK_B` and so on keep a copy, and `tools/diff-models.mjs` compares two.

## Known problems

- The 3D views in both topics are broken: their builds (`starter-2x1`, `stability-overhang`, `stability-repair`) are not in the repository, because `models/` is ignored. `node tools/check-rules.mjs --write` needs `starter-2x1` too. **Suggested next step:** restore them in a tracked folder for topic builds, apart from personal saves and out of the load list. Not decided yet.
- Turrets and shotgun traps are only drawn. They don't shoot, and their range is not shown.
- Two square roofs that cross at an outer corner are not joined.
- Not tested: real fullscreen, and the frame rate on an ordinary player's PC. On foot, opening and climbing were tried in the browser only with the square sheet metal hatch; the others were checked in pictures and by `tools/check-walk.mjs`.

## Not confirmed in the game

- Ladder climbing: the speed and the controls are estimates.
- How near a deployable must be before Shift snaps it. 60 cm is an estimate.
- Why the tool cupboard only turns 180 degrees. The game's file says 90; the 180 comes from playing.
- Which way walls, roofs and stairs face when placed on foot.
- Whether explosives do more damage to a wall's soft side. Guides disagree; see `tests/soft-side-explosives.json`.
- Extra upkeep for groups over 4 players, and the upkeep steps at 15, 50 and 125 blocks on PC.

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
