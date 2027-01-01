import { connect, createServer } from "net";
import { mkdirSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { createHash } from "crypto";
import { stat } from "fs/promises";
import { setTimeout as sleep } from "timers/promises";
import { join } from "path";
import type Fuse from "@cocalc/fuse-native";
import { OVC_DIR, SOCK_PATH, PID_PATH, CACHE_DIR, overlappingMount, overlayDir, repoDir } from "@ovc/shared/core/ipc.ts";
import { localBlobs } from "@ovc/shared/storage/objects.ts";
import { fetchBlobs, fetchHistory, fetchObject, push, whoami, type Progress } from "@ovc/shared/storage/sync.ts";
import type { Request, Response } from "@ovc/shared/core/ipc.ts";
import type { TreeEntry } from "@ovc/shared/core/remote-client.ts";
import { BlobStore } from "./core/store.ts";
import { Checkout } from "./core/checkout.ts";
import { mountNfs, type NfsMount } from "./channels/nfs/index.ts";
import type { WinfspMount } from "./channels/windows.ts";

mkdirSync(OVC_DIR, { recursive: true });
mkdirSync(CACHE_DIR, { recursive: true });

interface Mount {
  remote: string;
  mountpoint: string;
  fuse?: Fuse;
  nfs?: NfsMount;
  winfsp?: WinfspMount;
  checkout: Checkout;
}

const mounts = new Map<string, Mount>(); // key: mountpoint
const MOUNT_TIMEOUT_MS = 15_000;
// Linux: how long the kernel may reuse a file's name, size and mode without asking the daemon. It isn't told when a
// pull changes files, and cuts reads off at the old size until this runs out, so "update" waits it out before replying.
// 0 needs no wait but makes `ls -lR` about 25x slower. shortcut: a program reading during the pull can still get
// old sizes for this long; closing that needs cache invalidation, which fuse-native doesn't expose.
const KERNEL_CACHE_S = 0.2;
const KERNEL_CACHE_WAIT_MS = KERNEL_CACHE_S * 1000 + 50;

// Mounts to bring back when the daemon starts. Shutdown leaves it alone; only `ovc rm` removes an entry.
const MOUNTS_PATH = join(OVC_DIR, "mounts.json");
function saveMounts() {
  writeFileSync(MOUNTS_PATH, JSON.stringify([...mounts.values()].map(({ remote, mountpoint }) => ({ remote, mountpoint }))));
}

function hashOf(s: string): string {
  return createHash("sha256").update(s).digest("hex").slice(0, 16);
}

async function handleMount(remote: string, mountpoint: string, entries?: TreeEntry[]): Promise<Response> {
  if (mounts.has(mountpoint)) return { ok: false, error: `already mounted: ${mountpoint}` };
  // checked before mkdirSync: creating a folder inside our own mount blocks the thread that would serve it
  const overlap = overlappingMount(mountpoint, [...mounts.keys()]);
  if (overlap) return { ok: false, error: `${mountpoint} overlaps the mount at ${overlap}; pick a folder outside it` };
  try {
    mkdirSync(mountpoint, { recursive: true });
  } catch (e) {
    // a mountpoint left behind by a daemon that died without unmounting (e.g. kill -9)
    if ((e as NodeJS.ErrnoException).code === "ENOTCONN") {
      return { ok: false, error: `${mountpoint} is a stale mount from a previous daemon; run: fusermount3 -uz ${mountpoint}` };
    }
    throw e;
  }

  // Blobs are shared by every mount of a remote; overlays (local edits) are per mount.
  // Blobs already committed from this mountpoint come off disk instead of over the network.
  const ovc = repoDir(mountpoint);
  const store = new BlobStore(remote, join(CACHE_DIR, "blobs", hashOf(remote)), localBlobs(ovc), (h) => fetchObject(remote, h));
  let checkout: Checkout;
  try {
    // restores the saved tree (and local edits) if this mountpoint was mounted before
    checkout = new Checkout(store, overlayDir(mountpoint), mountpoint);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
  if (!checkout.restored) {
    if (!entries) return { ok: false, error: `no saved tree for ${mountpoint}; run ovc clone` };
    checkout.loadTree(entries);
  }

  // experimental: OVC_CHANNEL=nfs mounts through the built-in NFS client (read-only for now)
  if (process.env.OVC_CHANNEL === "nfs") {
    try {
      const nfs = await mountNfs(checkout, mountpoint);
      mounts.set(mountpoint, { remote, mountpoint, nfs, checkout });
      saveMounts();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  if (process.platform === "win32") {
    try {
      // imported here so Linux and macOS never load Koffi or WinFsp
      const { mountWinfsp } = await import("./channels/windows.ts");
      const winfsp = await mountWinfsp(checkout, mountpoint, ovc);
      mounts.set(mountpoint, { remote, mountpoint, winfsp, checkout });
      saveMounts();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  // imported here so Windows, which has no FUSE, never loads fuse-native
  const { default: Fuse } = await import("@cocalc/fuse-native");
  const { fuseOps } = await import("./channels/fuse.ts");
  const { macosOps, macosMountOptions } = await import("./channels/macos.ts");
  const fuse =
    process.platform === "darwin"
      ? new Fuse(mountpoint, macosOps(checkout), macosMountOptions(mountpoint))
      : // nonEmpty: libfuse 2 refuses a folder with files in it, and `remote add origin` mounts over the
        // folder's own files (which stay underneath, so every later remount needs it too).
        // defaultPermissions (a flag, though typed as a string): the kernel checks file modes; without it
        // access(2), so `[ -x file ]`, always succeeds
        new Fuse(mountpoint, fuseOps(checkout), {
          force: true,
          mkdir: true,
          nonEmpty: true,
          defaultPermissions: "true",
          entryTimeout: KERNEL_CACHE_S,
          attrTimeout: KERNEL_CACHE_S,
        });
  const underneath = (await stat(mountpoint)).dev;
  return new Promise((resolve) => {
    // fuse-native never calls back when the native mount fails (seen with macFUSE/FSKit),
    // so give up after a while instead of leaving `ovc clone` hanging.
    const timer = setTimeout(
      () => resolve({ ok: false, error: `mount timed out after ${MOUNT_TIMEOUT_MS / 1000}s (see daemon log / macFUSE setup)` }),
      MOUNT_TIMEOUT_MS,
    );
    fuse.mount(async (err) => {
      if (err) {
        clearTimeout(timer);
        return resolve({ ok: false, error: String(err) });
      }
      mounts.set(mountpoint, { remote, mountpoint, fuse, checkout });
      saveMounts();
      // macFUSE/FSKit calls back before the mount is visible; replying then lets `ovc remote add`
      // return while files written next still land in the folder underneath, so the first commit
      // misses them. Wait until the path is served by the mount.
      await untilMounted(mountpoint, underneath);
      clearTimeout(timer);
      resolve({ ok: true });
    });
  });
}

/**
 * Resolves once `mountpoint` is on a different device than the folder it covers. Async stat on
 * purpose: it runs off the JS thread, which must stay free to answer the mount's getattr.
 */
async function untilMounted(mountpoint: string, underneath: number) {
  for (let i = 0; i < 100; i++) {
    if ((await stat(mountpoint).catch(() => null))?.dev !== underneath) return;
    await sleep(50);
  }
}

async function handleUnmount(mountpoint: string, forget = true): Promise<Response> {
  const mount = mounts.get(mountpoint);
  if (!mount) return { ok: false, error: `not mounted: ${mountpoint}` };
  const other = mount.nfs ?? mount.winfsp;
  if (other) {
    try {
      await other.unmount();
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    mounts.delete(mountpoint);
    if (forget) saveMounts();
    return { ok: true };
  }
  const fuse = mount.fuse!;
  return new Promise((resolve) => {
    fuse.unmount((err) => {
      if (err) return resolve({ ok: false, error: String(err) });
      mounts.delete(mountpoint);
      if (forget) saveMounts();
      resolve({ ok: true });
    });
  });
}

/** Settles once the mounts of the previous run are back. */
let remounted: Promise<void> = Promise.resolve();

async function handle(req: Request, progress: (p: Progress) => void = () => {}): Promise<Response> {
  // until then a mountpoint is still the empty folder underneath, and `status` would leave its mount out
  await remounted;
  switch (req.cmd) {
    case "mount":
      return handleMount(req.remote, req.mountpoint, req.entries);
    case "files": {
      const mount = mounts.get(req.mountpoint);
      if (!mount) return { ok: false, error: `not mounted: ${req.mountpoint}` };
      return { ok: true, files: mount.checkout.workingFiles() };
    }
    case "update": {
      const mount = mounts.get(req.mountpoint);
      if (!mount) return { ok: false, error: `not mounted: ${req.mountpoint}` };
      mount.checkout.applyUpdate(req.update);
      if (process.platform === "linux" && mount.fuse && req.update.deletes.length + req.update.writes.length > 0) {
        await new Promise((resolve) => setTimeout(resolve, KERNEL_CACHE_WAIT_MS));
      }
      return { ok: true };
    }
    case "committed": {
      const mount = mounts.get(req.mountpoint);
      if (!mount) return { ok: false, error: `not mounted: ${req.mountpoint}` };
      mount.checkout.onCommitted(req.files);
      return { ok: true };
    }
    case "unmount":
      return handleUnmount(req.mountpoint);
    case "status":
      return { ok: true, mounts: [...mounts.values()].map(({ remote, mountpoint }) => ({ remote, mountpoint })) };
    // the CLI's server traffic: errors come back as { ok: false, error } with the same message
    case "push": {
      const opts = { commit: req.commit, token: req.token, onProgress: req.progress ? progress : undefined };
      return { ok: true, result: await push(req.ovc, req.remote, req.branch, opts) };
    }
    case "fetch": {
      const opts = { token: req.token, onProgress: req.progress ? progress : undefined };
      return { ok: true, result: await fetchHistory(req.ovc, req.remote, req.branch, opts) };
    }
    case "blobs": {
      const opts = { token: req.token, onProgress: req.progress ? progress : undefined };
      return { ok: true, result: await fetchBlobs(req.ovc, req.remote, req.hashes, opts) };
    }
    case "whoami":
      return { ok: true, result: await whoami(req.origin, req.token) };
    case "shutdown":
      setTimeout(shutdown, 50); // after the reply is written
      return { ok: true };
  }
  // an older daemon still running after an upgrade lands here for commands it doesn't know
  return { ok: false, error: `daemon doesn't support '${(req as { cmd: string }).cmd}'; run ovc daemon restart` };
}

async function shutdown() {
  for (const mp of [...mounts.keys()]) await handleUnmount(mp, false);
  try {
    unlinkSync(SOCK_PATH);
    unlinkSync(PID_PATH);
  } catch {
    // already gone
  }
  process.exit(0);
}

// systemd stops the service with SIGTERM; unmount first or the mountpoints stay stuck
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

// A stale unix socket file blocks listen(), so remove it, but only when no daemon answers on it: deleting a live
// daemon's socket would leave two daemons serving the same mounts. Windows named pipes vanish with their process,
// and a second listen() on a live one fails.
if (process.platform !== "win32" && existsSync(SOCK_PATH)) {
  const live = await new Promise<boolean>((resolve) => {
    const s = connect(SOCK_PATH, () => (s.destroy(), resolve(true)));
    s.on("error", () => resolve(false));
  });
  if (live) {
    console.error(`ovc daemon already running on ${SOCK_PATH}`);
    process.exit(0); // not a failure: launchd/systemd must not restart it in a loop
  }
  unlinkSync(SOCK_PATH);
}

/**
 * The message the CLI shows for a failed request. Node's fetch says only "fetch failed" when it
 * can't reach a server; name the cause the way the CLI did when it fetched under Bun.
 */
function describeError(e: unknown): string {
  const err = e as Error & { cause?: { code?: string; message?: string } };
  if (err?.message === "fetch failed" && err.cause) {
    return `${err.cause.code ?? err.cause.message}: Unable to connect. Is the computer able to access the url?`;
  }
  return err?.message ?? String(e);
}

const server = createServer((socket) => {
  let buf = "";
  socket.on("data", async (chunk) => {
    buf += chunk.toString("utf8");
    const nl = buf.indexOf("\n");
    if (nl === -1) return;
    const line = buf.slice(0, nl);
    let res: Response;
    try {
      // progress lines go out as work finishes; a CLI that disconnected just stops getting them
      res = await handle(JSON.parse(line), (p) => {
        if (!socket.destroyed) socket.write(JSON.stringify({ progress: p }) + "\n");
      });
    } catch (e) {
      res = { ok: false, error: describeError(e) };
    }
    socket.end(JSON.stringify(res) + "\n");
  });
});

server.listen(SOCK_PATH, () => {
  writeFileSync(PID_PATH, String(process.pid));
  console.log(`ovc daemon listening on ${SOCK_PATH}`);
  remounted = remountSaved();
});

async function remountSaved() {
  const saved: { remote: string; mountpoint: string }[] = existsSync(MOUNTS_PATH)
    ? JSON.parse(readFileSync(MOUNTS_PATH, "utf8"))
    : [];
  for (const m of saved) {
    // one bad saved mount (e.g. stale from a killed daemon) must not stop the others from coming back
    const res = await handleMount(m.remote, m.mountpoint).catch((e) => ({ ok: false, error: String(e) }) as const);
    if (!res.ok) console.error(`could not remount ${m.mountpoint}: ${res.error}`);
  }
}
