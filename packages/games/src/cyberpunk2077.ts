import type { GameAdapter } from '@modmanager/core';

/**
 * Cyberpunk 2077. Pure data: edit the lists below when frameworks move or new ones appear.
 * Framework marker paths should be re-verified against current releases of each framework.
 */
export const cyberpunk2077: GameAdapter = {
  id: 'cyberpunk2077',
  name: 'Cyberpunk 2077',
  exePath: 'bin/x64/Cyberpunk2077.exe',
  stores: {
    steam: { appId: '1091500', installDir: 'Cyberpunk 2077' },
    gog: { id: '1423049311' },
    epic: { displayName: 'Cyberpunk 2077' },
  },
  protectedPaths: [
    'bin/x64/Cyberpunk2077.exe',
    'REDprelauncher.exe',
    'archive/pc/content/',
    'archive/pc/ep1/',
  ],
  knownRoots: ['archive', 'bin', 'r6', 'red4ext', 'engine', 'mods'],
  looseFileRules: [
    { ext: '.archive', dir: 'archive/pc/mod/' },
    { ext: '.xl', dir: 'archive/pc/mod/' },
    { ext: '.reds', dir: 'r6/scripts/' },
    { ext: '.yaml', dir: 'r6/tweaks/' },
  ],
  frameworks: [
    { id: 'red4ext', name: 'RED4ext', markers: ['red4ext/RED4ext.dll'], url: 'https://www.nexusmods.com/cyberpunk2077/mods/2380' },
    { id: 'cet', name: 'Cyber Engine Tweaks', markers: ['bin/x64/plugins/cyber_engine_tweaks.asi'], url: 'https://www.nexusmods.com/cyberpunk2077/mods/107' },
    { id: 'redscript', name: 'redscript', markers: ['engine/tools/scc.exe'], url: 'https://www.nexusmods.com/cyberpunk2077/mods/1511' },
    { id: 'archivexl', name: 'ArchiveXL', markers: ['red4ext/plugins/ArchiveXL/ArchiveXL.dll'], url: 'https://www.nexusmods.com/cyberpunk2077/mods/4198' },
    { id: 'tweakxl', name: 'TweakXL', markers: ['red4ext/plugins/TweakXL/TweakXL.dll'], url: 'https://www.nexusmods.com/cyberpunk2077/mods/4197' },
    { id: 'codeware', name: 'Codeware', markers: ['red4ext/plugins/Codeware/Codeware.dll'], url: 'https://www.nexusmods.com/cyberpunk2077/mods/7780' },
  ],
  requirementRules: [
    { framework: 'redscript', pathPrefix: 'r6/scripts/' },
    { framework: 'tweakxl', pathPrefix: 'r6/tweaks/' },
    { framework: 'archivexl', ext: '.xl' },
    { framework: 'cet', pathPrefix: 'bin/x64/plugins/cyber_engine_tweaks/mods/' },
    { framework: 'red4ext', pathPrefix: 'red4ext/plugins/' },
  ],
};
