export * from './cyberpunk2077.js';
export * from './detect.js';
export * from './platform.js';
export * from './vdf.js';
import { cyberpunk2077 } from './cyberpunk2077.js';
import type { GameAdapter } from '@modmanager/core';

/** All bundled game adapters, by id. */
export const adapters: Record<string, GameAdapter> = { [cyberpunk2077.id]: cyberpunk2077 };
