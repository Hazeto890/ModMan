/** Describes one game. Pure data, so adapters can be added without touching the engine. */
export interface FrameworkDef {
  id: string;
  name: string;
  /** Game-relative files; the framework counts as installed if ANY exists on disk or is provided by an enabled mod. */
  markers: string[];
  url?: string;
}

export interface RequirementRule {
  framework: string;
  /** Mod file path (lowercase compare) starts with this. */
  pathPrefix?: string;
  /** Mod file path ends with this (e.g. ".xl"). */
  ext?: string;
}

/** Loose files with no folder structure are placed in `dir` (must end with "/"). */
export interface LooseFileRule {
  ext: string;
  dir: string;
}

export interface GameAdapter {
  id: string;
  name: string;
  /** Game-relative path of the main exe; used to validate a game folder. */
  exePath: string;
  stores?: {
    steam?: { appId: string; installDir: string };
    gog?: { id: string };
    epic?: { displayName: string };
  };
  /** Game-relative paths needing explicit confirmation to modify. Trailing "/" = whole folder. */
  protectedPaths: string[];
  /** Top-level folders mods install into. Used to find where an archive maps onto the game folder. */
  knownRoots: string[];
  looseFileRules: LooseFileRule[];
  frameworks: FrameworkDef[];
  requirementRules: RequirementRule[];
}
