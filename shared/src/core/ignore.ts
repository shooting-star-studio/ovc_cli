import { join } from "node:path";

// ._* are the metadata files macOS writes next to files on filesystems without extended attributes
export const DEFAULT_IGNORE = ".ovc\nnode_modules\n.git\n._*\n.DS_Store\n";

export type IsIgnored = (relPath: string, name: string) => boolean;

// Patterns match a basename ("node_modules") or a repo-relative path/glob ("src/*.log").
export function makeIgnore(text: string): IsIgnored {
  const globs = text
    .split("\n")
    .map((l) => l.trim().replace(/\/$/, ""))
    .filter((l) => l && !l.startsWith("#"))
    .map((p) => new Bun.Glob(p));
  return (relPath, name) => {
    // .ovc is never snapshotted, so the repo can't swallow itself; its workflows are the one exception
    if (relPath === ".ovc" || relPath === ".ovc/workflows") return false;
    if (relPath.startsWith(".ovc/") && !relPath.startsWith(".ovc/workflows/")) return true;
    return globs.some((g) => g.match(name) || g.match(relPath));
  };
}

/** The ignore file at a working copy's root: committed, so everyone who clones gets the same rules. */
export const IGNORE_FILE = ".ovcignore";

const read = async (path: string, fallback: string) => {
  const file = Bun.file(path);
  return (await file.exists()) ? file.text() : fallback;
};

/** The local rules in `.ovc/ignore` plus the shared ones in `<root>/.ovcignore`. */
export async function loadIgnore(ovc: string, root: string): Promise<IsIgnored> {
  return makeIgnore(`${await read(join(ovc, "ignore"), DEFAULT_IGNORE)}\n${await read(join(root, IGNORE_FILE), "")}`);
}

/** `isIgnored` that never hides a tracked file or a folder leading to one, so ignoring it doesn't record a delete. */
export function exceptTracked(isIgnored: IsIgnored, tracked: Iterable<string>): IsIgnored {
  const keep = new Set<string>();
  for (const path of tracked) {
    const parts = path.split("/");
    parts.forEach((_, i) => keep.add(parts.slice(0, i + 1).join("/")));
  }
  // the whole path is checked: an untracked file in an ignored folder stays ignored even when the folder is walked
  return (relPath) => !keep.has(relPath) && ignoredPath(isIgnored, relPath);
}

/** True when `relPath` or any folder above it is ignored, so "node_modules" also covers "node_modules/x.js". */
export function ignoredPath(isIgnored: IsIgnored, relPath: string): boolean {
  const parts = relPath.split("/");
  return parts.some((name, i) => isIgnored(parts.slice(0, i + 1).join("/"), name));
}
