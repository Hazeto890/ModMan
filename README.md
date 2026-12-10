# ModManager

A portable, stability-first mod manager. Mods are deployed **directly into the game folder**, but every
change is journaled, every replaced original file is backed up, and everything can be undone.

Status: early. Implemented and tested: the `core` engine (install / deploy / backup / recovery / archive
extraction / root detection / framework requirements) and the Cyberpunk 2077 adapter with Steam, GOG and
Epic detection. Source integrations (Nexus, GameBanana, MixMods) and the Electron UI come next.

Archives: zip and 7z. RAR is not supported yet (clear error is shown).

## Layout

```
packages/
  core/      deploy engine: manifest, planner, journal, backups, drift detection (pure Node, no UI)
  games/     game adapters (data) + store detection; Cyberpunk 2077 included
  sources/   (planned) Nexus / GameBanana / MixMods
apps/
  desktop/   (planned) Electron + React shell, embedded browser + adblock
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
