# ModManager

A portable, stability-first mod manager. Mods are deployed **directly into the game folder**, but every
change is journaled, every replaced original file is backed up, and everything can be undone.

Status: early. The `core` engine (install / deploy / backup / recovery) is implemented and tested.
Game adapters, source integrations (Nexus, GameBanana, MixMods) and the Electron UI come next.

## Layout

```
packages/
  core/      deploy engine: manifest, planner, journal, backups, drift detection (pure Node, no UI)
  games/     (planned) game adapters, e.g. Cyberpunk 2077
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
npm run typecheck
npm test
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for the design rules.
