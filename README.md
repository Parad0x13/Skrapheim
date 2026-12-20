# Skrapheim

A local workbench for taking apart the mechanics of the PC game [Rust](https://rust.facepunch.com). The name is Norwegian for "home of scrap".

This is about the game, not the programming language.

## What it does

- **Base builder in 3D.** Place foundations, walls, doors, roofs, stairs and deployables. Pieces snap, collide and hold each other up by rules worked out from the game's own files.
- **First person view.** Walk through your base, and build with a hammer, a building plan and a hotbar, much as in the game.
- **Stability and cost.** See how well each piece is supported, what falls when you remove one, and what the base costs.
- **Step by step player.** Replay a build one piece at a time.
- **Topics and tests.** Short write-ups of game mechanics, and tests to run in the game to check them.
- **Chat with Claude.** An optional chat box on the page, connected to a [Claude Code](https://claude.com/claude-code) session running in this folder.

## Running it

You need Windows and [Node.js](https://nodejs.org). There is nothing else to install.

1. Download or clone this repository.
2. Run `run.bat`. It opens http://localhost:4252 in your browser.
3. Type `restart` or `shutdown` in its window when you need to.

The server only answers on your own PC.

If Rust is installed, the page also lists the game's items. It looks in the standard Steam folder; set `RUST_DIR` if yours is somewhere else.

### Game models (optional)

Without this step, pieces are drawn as simple shapes. To see the game's own models, run `tools\update-game-data.bat`. It needs [Python](https://www.python.org) and an installed copy of Rust, and reads the models from that copy. Run it again after a game update.

Those models belong to Facepunch. They stay in `public/game-assets/`, which git ignores. Please don't publish them, including in GLB exports made with the "Game models" look.

## First person controls

| Key | Action |
| --- | --- |
| W A S D, Space, Shift, Ctrl | Move, jump, run, crouch |
| 1 to 6 | Hotbar |
| Tab | Choose what is on the hotbar |
| Left click | Place |
| Right click | Wheel for the building plan or hammer |
| R | Turn the piece, or remove with the hammer |
| Hold Shift while placing a deployable | Snap to walls, corners and other deployables |
| Numpad 1 to 4 | Build in wood, stone, sheet metal or armored |
| E | Open or close a door or hatch |
| W on a ladder | Climb up, or down while you look down |
| F | Fly |
| X | See through the building |
| C | Show collision shapes |
| T or Enter | Chat |
| Esc | Menu, with save and load |

## Where your files go

Saved builds (`models/`) and the chat log (`data/`) stay on your PC. Git ignores both.

## How accurate is it?

Sizes, snap points, support values and costs are read from the game's files. Some things are measured from screenshots, and a few, such as walking speed, are estimates. `CLAUDE.md` says which is which. The game changes often, so check anything important in the game.

## Not affiliated with Facepunch

This is a fan project. It is not made, endorsed or supported by Facepunch Studios. Rust and its content belong to them. Skrapheim only reads files on disk and doesn't touch the running game.

## License

[MIT No Attribution](LICENSE): do what you like with it, no credit needed.

That covers Skrapheim's own code and writing, not what belongs to others:

- The game data in `public/building-data.js`, and any models you extract, come from Rust and belong to Facepunch.
- [three.js](https://threejs.org), in `public/vendor/three/`, has its own MIT license, which does ask you to keep its notice.

## Made with the help of AI

This project was developed with the aid of artificial intelligence, including its code and writing. Mistakes are possible, so check anything important yourself.
