import { describe, expect, it } from 'vitest';
import {
  deploy, findDrift, loadState, plan, recover, setEnabled, setPriority, type Context,
} from '../src/index.js';
import { addTestMod, makeEnv, snapshot, type Env } from './helpers.js';

class InjectedCrash extends Error {}

const ORIGINALS = {
  'bin/game.exe': 'EXE',
  'archive/pc/content/base.archive': 'BASE',
  'engine/config/user.ini': 'INI-ORIGINAL',
  'r6/scripts/core.reds': 'CORE',
};

/** Scenario 1: fresh install of three overlapping mods onto a vanilla game. */
async function scenarioInstall(): Promise<Env> {
  const env = await makeEnv(ORIGINALS);
  await addTestMod(env, 'a', { 'engine/config/user.ini': 'A', 'archive/pc/mod/a.archive': 'A1', 'r6/scripts/a/a.reds': 'AR' }, { priority: 1 });
  await addTestMod(env, 'b', { 'engine/config/user.ini': 'B', 'r6/scripts/core.reds': 'B-CORE', 'bin/x64/plugins/b.asi': 'ASI' }, { priority: 2 });
  await addTestMod(env, 'c', { 'archive/pc/mod/a.archive': 'C1', 'deep/new/dir/c.txt': 'C' }, { priority: 3 });
  return env;
}

/** Scenario 2: everything deployed, then toggle/reprioritise and redeploy. */
async function scenarioReconfigure(): Promise<Env> {
  const env = await scenarioInstall();
  await deploy(env.ctx);
  await setEnabled(env.ctx, 'b', false);
  await setPriority(env.ctx, 'a', 10);
  await setEnabled(env.ctx, 'c', false);
  return env;
}

/** Run deploy crashing at the Nth fs step; returns true if it crashed. */
async function deployCrashingAt(env: Env, n: number): Promise<boolean> {
  let count = 0;
  const ctx: Context = {
    ...env.ctx,
    hook: () => {
      if (++count === n) throw new InjectedCrash(`step ${n}`);
    },
  };
  try {
    await deploy(ctx);
    return false;
  } catch (e) {
    if (e instanceof InjectedCrash) return true;
    throw e;
  }
}

describe.each([
  ['fresh install', scenarioInstall],
  ['reconfigure', scenarioReconfigure],
])('fault injection: %s', (_name, scenario) => {
  it('is consistent after a crash at every possible step', async () => {
    const clean = await scenario();
    await deploy(clean.ctx);
    const expected = await snapshot(clean.ctx.gameRoot);

    let crashes = 0;
    for (let n = 1; n < 500; n++) {
      const env = await scenario();
      if (!(await deployCrashingAt(env, n))) break; // n is past the last step: done
      crashes++;

      // "Restart the app": recover any journal, then the user redeploys.
      await recover(env.ctx);
      await deploy(env.ctx);

      expect(await snapshot(env.ctx.gameRoot), `crash at step ${n}`).toEqual(expected);
      const state = await loadState(env.ctx);
      expect(plan(state), `crash at step ${n}: plan not empty`).toEqual([]);
      expect(await findDrift(env.ctx, state), `crash at step ${n}: drift`).toEqual([]);
    }
    expect(crashes).toBeGreaterThan(20); // sanity: we really did exercise many steps
  }, 120_000);

  it('can still restore vanilla after a mid-deploy crash + recovery', async () => {
    const vanillaEnv = await makeEnv(ORIGINALS);
    const vanilla = await snapshot(vanillaEnv.ctx.gameRoot);
    const env = await scenario();
    await deployCrashingAt(env, 12);
    await recover(env.ctx);
    await deploy(env.ctx, { vanilla: true });
    expect(await snapshot(env.ctx.gameRoot)).toEqual(vanilla);
  });
});
