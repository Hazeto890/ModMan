# Design rules

1. **Never touch a game file the manifest doesn't know about**, except to back it up first.
2. **Deployment is computed, not incremental.** `plan(state)` diffs desired vs. deployed and returns ops.
3. **Every op is idempotent** and runs through `journal.json`, so an interrupted deploy rolls forward on restart.
4. **Write order for a replaced file:** back up original -> persist that in `state.json` -> overwrite.
5. **All writes are atomic:** write `name.tmp` / `name.mmtmp`, fsync, rename.
6. **Paths are untrusted.** Always go through `normalizeRel` / `resolveInside`.
7. **No silent restores over user edits.** Drift raises `DriftError` unless the caller opts in.

8. **Engine stays game-agnostic.** Anything game-specific is data in a `GameAdapter` (packages/games).
9. **Archives are untrusted.** Extract to a scratch folder, then `detectRoot` + `addMod` validate paths and reject symlinks.

## state.json (schemaVersion 1)

| field | meaning |
|---|---|
| `mods[id]` | name, version, `enabled`, `priority` (higher wins), `files[] {path, hash, size}`, `requires[]` (framework ids), `source` |
| `originals[key]` | what was at a path before any mod: `existed`, `hash` (backup is `backups/<hash>`) |
| `deployed[key]` | what the manager believes is on disk: `owner` mod id + `hash` |
| `createdDirs[]` | directories the manager created (the only ones it may prune) |

`key` is the lowercase game-relative posix path. Bump `SCHEMA_VERSION` and add a step in `migrate()` for any change.

## Tests

`test/fault-injection.test.ts` crashes a deploy at every filesystem step, recovers, and asserts the game
folder equals the clean-run result. Any change to `deploy.ts` must keep it green.
