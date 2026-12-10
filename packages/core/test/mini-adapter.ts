import type { GameAdapter } from '../src/index.js';

/** Tiny adapter used by engine tests so core stays game-agnostic. */
export const miniAdapter: GameAdapter = {
  id: 'mini',
  name: 'Mini Game',
  exePath: 'bin/game.exe',
  protectedPaths: ['bin/game.exe'],
  knownRoots: ['archive', 'bin', 'scripts'],
  looseFileRules: [
    { ext: '.pak', dir: 'archive/mods/' },
    { ext: '.script', dir: 'scripts/' },
  ],
  frameworks: [{ id: 'loader', name: 'Loader', markers: ['bin/loader.dll'] }],
  requirementRules: [{ framework: 'loader', pathPrefix: 'scripts/' }],
};
