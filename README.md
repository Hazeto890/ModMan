# ModManager

A portable, stability-first mod manager. Mods are deployed **directly into the game folder**, but every
change is journaled, every replaced original file is backed up, and everything can be undone.

Status: early. Implemented and tested: the `core` engine (install / deploy / backup / recovery / archive
extraction / root detection / framework requirements) and the Cyberpunk 2077 adapter with Steam, GOG and
Epic detection. The Electron UI (setup, add/toggle/reorder/remove mods, verify, restore vanilla) is in `apps/desktop`.
Source integrations (Nexus, GameBanana, MixMods) and the embedded browser come next.

Archives: zip and 7z. RAR is not supported yet (clear error is shown).

## Run the app (Windows / macOS / Linux)

Requires [Node.js 20+](https://nodejs.org) and git (or use GitHub's "Download ZIP").

```
git clone https://github.com/<you>/<repo>.git
cd <repo>
npm install
npm run desktop
```

`npm run desktop` builds everything and opens the app. Pick your game folder (auto-detected from Steam/GOG/Epic),
drag mod archives onto the window, and tick/untick mods. All manager files (downloads, library, backups, state,
browser cache) live in `<repo>/data/` and nothing is written to `%AppData%`.

Testing safely: use **Verify** to compare the game folder with what was deployed, and **Restore vanilla** to undo
everything. Steam's "Verify integrity of game files" also restores originals; the manager will flag the difference.

## Layout

```
packages/
  core/      deploy engine: manifest, planner, journal, backups, drift detection (pure Node, no UI)
  games/     game adapters (data) + store detection; Cyberpunk 2077 included
  sources/   (planned) Nexus / GameBanana / MixMods
apps/
  desktop/   Electron + React shell (embedded browser + adblock planned). Logic lives in src/main/service.ts
```

## Portable data folder

```
ModManager/data/games/<game>/
  downloads/  library/<modId>/  backups/<sha256>  state.json  state.json.bak  journal.json
```

## Develop

```
npm install
npm run build      # core must be built before games is type-checked/built
npm run typecheck
npm test
```

Adding a game = one new file in `packages/games/src` exporting a `GameAdapter` (see `cyberpunk2077.ts`).

See [CONTRIBUTING.md](CONTRIBUTING.md) for the design rules.
