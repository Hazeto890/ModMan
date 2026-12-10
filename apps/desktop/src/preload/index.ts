import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { METHODS } from '../shared/types.js';

const api: Record<string, unknown> = {};
for (const m of METHODS) api[m] = (...args: unknown[]) => ipcRenderer.invoke('mm:invoke', m, ...args);
// Dropped File objects no longer expose .path; this is the supported way to get it.
api.pathForFile = (file: File) => webUtils.getPathForFile(file);

contextBridge.exposeInMainWorld('api', api);
