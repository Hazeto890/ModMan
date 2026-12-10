import type { Api, Envelope, ErrorInfo } from '../shared/types';

type Raw = { [K in keyof Api]: (...a: Parameters<Api[K]>) => Promise<Envelope<Awaited<ReturnType<Api[K]>>>> } & {
  pathForFile(file: File): string;
};

declare global {
  interface Window {
    api: Raw;
  }
}

export class AppError extends Error {
  constructor(public info: ErrorInfo) {
    super(info.message);
    this.name = info.name;
  }
}

/** Calls the main process; failures come back as a thrown AppError carrying the error type + data. */
export const api = new Proxy({} as Api, {
  get:
    (_t, method: string) =>
    async (...args: unknown[]) => {
      const raw = window.api as unknown as Record<string, (...a: unknown[]) => Promise<Envelope<unknown>>>;
      const r = await raw[method]!(...args);
      if (!r.ok) throw new AppError(r.error);
      return r.value;
    },
});

export const pathForFile = (f: File) => window.api.pathForFile(f);
