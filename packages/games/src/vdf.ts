/** Minimal parser for Valve's KeyValues text format (libraryfolders.vdf, appmanifest_*.acf). */
export interface Vdf {
  [key: string]: string | Vdf;
}

const unescape = (s: string) => s.replace(/\\(.)/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));

export function parseVdf(text: string): Vdf {
  const root: Vdf = {};
  const stack: Vdf[] = [root];
  let key: string | null = null;
  const clean = text.replace(/^\s*\/\/.*$/gm, '');
  for (const m of clean.matchAll(/"((?:[^"\\]|\\.)*)"|([{}])/g)) {
    const top = stack[stack.length - 1]!;
    if (m[2] === '{') {
      if (key === null) throw new Error('VDF: "{" without a key');
      const obj: Vdf = {};
      top[key] = obj;
      stack.push(obj);
      key = null;
    } else if (m[2] === '}') {
      if (stack.length === 1) throw new Error('VDF: unbalanced "}"');
      stack.pop();
      key = null;
    } else {
      const s = unescape(m[1] ?? '');
      if (key === null) key = s;
      else {
        top[key] = s;
        key = null;
      }
    }
  }
  if (stack.length !== 1) throw new Error('VDF: unbalanced "{"');
  return root;
}

/** Case-insensitive lookup (Steam files mix "AppState"/"appstate" etc.). */
export function vget(obj: Vdf | string | undefined, ...keys: string[]): string | Vdf | undefined {
  let cur: string | Vdf | undefined = obj;
  for (const k of keys) {
    if (typeof cur !== 'object' || cur === null) return undefined;
    const hit = Object.keys(cur).find((x) => x.toLowerCase() === k.toLowerCase());
    cur = hit === undefined ? undefined : cur[hit];
  }
  return cur;
}
