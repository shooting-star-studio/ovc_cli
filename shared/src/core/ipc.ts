import { createHash } from "crypto";
import { join, sep } from "path";
import type { TreeEntry } from "./remote-client.ts";
import type { Update } from "./update.ts";
import type { Progress } from "../storage/sync.ts";
import { OVC_DIR, RELEASE_DIR } from "./paths.ts";

// The state folders live in paths.ts (auth-token.ts needs OVC_DIR too); re-exported for the CLI and daemon.
export { FROM_SOURCE, OVC_DIR, RELEASE_DIR } from "./paths.ts";
// Windows has no unix sockets for Node/Bun to share, so the daemon listens on a named pipe there. Pipe names are
// machine-wide: any folder but the release default gets its own pipe, so two daemons never answer for each other.
export const PIPE_PATH = "\\\\.\\pipe\\ovc-daemon";
const pipePath = () =>
  OVC_DIR.toLowerCase() === RELEASE_DIR.toLowerCase()
    ? PIPE_PATH
    : `${PIPE_PATH}-${createHash("sha256").update(OVC_DIR.toLowerCase()).digest("hex").slice(0, 8)}`;
export const SOCK_PATH = process.platform === "win32" ? pipePath() : join(OVC_DIR, "daemon.sock");
export const PID_PATH = join(OVC_DIR, "daemon.pid");
export const CACHE_DIR = join(OVC_DIR, "cache");

/** Repository metadata (HEAD, refs, index, commits, trees) of a mount. Kept outside the mount. */
export const repoDir = (mountpoint: string) =>
  join(OVC_DIR, "repos", createHash("sha256").update(mountpoint).digest("hex").slice(0, 16));

/** A mount's saved tree and local edits (tree.json plus overlay copies). */
export const overlayDir = (mountpoint: string) =>
  join(CACHE_DIR, "overlay", createHash("sha256").update(mountpoint).digest("hex").slice(0, 16));

/**
 * An existing mount that `mountpoint` is inside of or would cover, if any. Mounting inside one of its
 * own mounts makes the daemon call into its own FUSE filesystem and hang; covering one hides it.
 */
export const overlappingMount = (mountpoint: string, mounts: string[]) =>
  mounts.find((mp) => mp === mountpoint || mountpoint.startsWith(mp + sep) || mp.startsWith(mountpoint + sep));

export type Request =
  // entries: the commit's files, used only when the mountpoint has no saved tree yet
  | { cmd: "mount"; remote: string; mountpoint: string; entries?: TreeEntry[] }
  | { cmd: "files"; mountpoint: string }
  | { cmd: "update"; mountpoint: string; update: Update }
  // committed: a file's content is now in the local object store, so its overlay copy is redundant
  | { cmd: "committed"; mountpoint: string; files: { repoPath: string; hash: string }[] }
  | { cmd: "unmount"; mountpoint: string }
  | { cmd: "status" }
  // Server traffic goes through the daemon: the CLI never talks HTTP. `ovc` is the repository's .ovc
  // folder (absolute), where the daemon stores what it downloads; `token` is the CLI's OVC_TOKEN, if set.
  // progress: send `{ progress }` lines before the reply. Opt-in, so a CLI that reads one line still works.
  | { cmd: "push"; ovc: string; commit: string | null; remote: string; branch: string; token?: string; progress?: boolean }
  | { cmd: "fetch"; ovc: string; remote: string; branch: string; token?: string; progress?: boolean }
  | { cmd: "blobs"; ovc: string; remote: string; hashes: string[]; token?: string; progress?: boolean }
  // ovc login: checks a token with the server before the CLI saves it
  | { cmd: "whoami"; origin: string; token: string }
  | { cmd: "shutdown" };

/**
 * One file as the CLI needs it to build a commit. `hash` is set for files nobody opened, so they're
 * never read; otherwise `path` is the overlay copy to hash. `mode` is the node's mode as is.
 */
export interface MountFile {
  repoPath: string;
  path: string;
  size: number;
  mode: number;
  hash?: string;
}

export type Response =
  | { ok: true; mounts?: { remote: string; mountpoint: string }[]; files?: MountFile[]; result?: unknown }
  | { ok: false; error: string };

/**
 * Sends one JSON request over the daemon socket (a named pipe on Windows) and resolves with the JSON
 * response line. Lines before it that hold `{ progress }` go to `onProgress`.
 */
export function send(req: Request, onProgress?: (p: Progress) => void): Promise<Response> {
  return new Promise((resolve, reject) => {
    const net = require("net");
    const socket = net.createConnection(SOCK_PATH);
    let buf = "";
    socket.on("connect", () => socket.write(JSON.stringify(req) + "\n"));
    socket.on("data", (chunk: Buffer) => {
      buf += chunk.toString("utf8");
      for (let nl = buf.indexOf("\n"); nl !== -1; nl = buf.indexOf("\n")) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let msg: unknown;
        try {
          msg = JSON.parse(line);
        } catch {
          socket.end();
          // daemons from before unknown commands got an error reply send back "undefined"
          return reject(new Error(`daemon sent an unexpected reply to '${req.cmd}'; it may be outdated, run ovc daemon restart`));
        }
        if (msg && typeof msg === "object" && "progress" in msg) {
          onProgress?.((msg as { progress: Progress }).progress);
          continue;
        }
        socket.end();
        return resolve(msg as Response);
      }
    });
    socket.on("error", reject);
  });
}
