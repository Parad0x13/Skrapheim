# Handover

Written 2026-12-19. `README.md` says what Skrapheim is and how to run it. `CLAUDE.md` has the standing instructions and how each part works, so this file only covers where things stand.

This repository is public. Write everything in it for strangers to read.

## Where things stand

Everything below works and is finished:

- 3D base builder with the game's snapping, collisions, stability, costs and protection, and a step by step player
- First person view: building plan, hammer, doors, material choice on the numpad, save and load
- Tab menu with three doors, the tool cupboard and two boxes, dragged onto the hotbar
- Deployables placed on foot, with Shift snapping to walls, corners and other deployables
- Topics on building grades and stability
- Public on GitHub with a README, an MIT-0 license and a notice that AI helped make it

## Known problems

- The 3D views in both topics are broken: their builds (`starter-2x1`, `stability-overhang`, `stability-repair`) were deleted, and `models/` is no longer in git. `node tools/check-rules.mjs --write` needs `starter-2x1` too. **Suggested next step:** restore them in a tracked folder for topic builds, apart from personal saves and out of the load list. Not decided yet.
- Not tested: real fullscreen, and the frame rate on an ordinary player's PC.

## Not confirmed in the game

- How near a deployable must be before Shift snaps it. 60 cm is an estimate.
- Why the tool cupboard only turns 180 degrees. The game's file says 90; the 180 comes from playing.
- Which way walls, roofs and stairs face when placed on foot.
- Whether explosives do more damage to a wall's soft side. Guides disagree; see `tests/soft-side-explosives.json`.
- Extra upkeep for groups over 4 players, and the upkeep steps at 15, 50 and 125 blocks on PC.

## Ideas not started

- More deployables in the Tab menu, such as the furnace, workbench and sleeping bag, which the builder already has
- Six building plan pieces that are still missing
- Slopes and uneven ground
- Topics on doors and raid costs, electricity, and maps

## Checks

Run these after changing the building or walking code:

```
node tools/check-rules.mjs
node tools/check-walk.mjs
```

The browser tests used during development were temporary and are not in the repository. `CLAUDE.md` has a warning to read before writing new ones.

## Before every push

- `data/`, `models/`, `public/game-assets/`, `CLAUDE.local.md` and `.claude/` must stay ignored. Personal notes belong in `CLAUDE.local.md`.
- No real names, email addresses, access tokens, chat messages or paths with a Windows username.
- No artwork or models from the game. Screenshots of the page contain them too.
