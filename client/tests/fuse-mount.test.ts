import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Request, Response } from "@ovc/shared/core/ipc.ts";

// Real mounts, for behavior that comes from the kernel. The daemon runs under Node, as in production.
// Root skips permission checks, so these don't run as root.
const canMount = process.platform === "linux" && existsSync("/dev/fuse") && process.getuid?.() !== 0;
const TIMEOUT_MS = 20_000;

type Send = (req: Request) => Promise<Response>;
/** Runs the real CLI against the test's daemon; resolves with its exit code. */
type Cli = (...args: string[]) => Promise<number>;

/** Runs `fn` with a daemon of its own, and stops it (which unmounts) afterwards. */
async function withDaemon(fn: (send: Send, mountpoint: string, cli: Cli) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "ovc-fuse-"));
  const mountpoint = join(dir, "mnt");
  const sock = join(dir, "home", "daemon.sock");
  const daemon = spawn("node", [join(import.meta.dir, "../src/daemon.ts")], {
    env: { ...process.env, OVC_HOME: join(dir, "home"), OVC_CHANNEL: "" },
    stdio: "ignore",
  });
  const exited = new Promise((resolve) => daemon.on("exit", resolve));
  const send: Send = (req) =>
    new Promise((resolve, reject) => {
      let buf = "";
      const s = connect(sock, () => s.write(JSON.stringify(req) + "\n"));
      s.on("data", (d) => (buf += d));
      s.on("end", () => resolve(JSON.parse(buf)));
      s.on("error", reject);
    });
  const cli: Cli = (...args) =>
    Bun.spawn(["bun", join(import.meta.dir, "../src/cli/cli.ts"), ...args], {
      cwd: dir,
      env: { ...process.env, OVC_HOME: join(dir, "home"), OVC_CHANNEL: "" },
      stdio: ["ignore", "ignore", "ignore"],
    }).exited;
  try {
    for (let i = 0; i < 100 && !existsSync(sock); i++) await Bun.sleep(50);
    await fn(send, mountpoint, cli);
  } finally {
    await cli("daemon", "stop"); // also one that a test started through the CLI
    daemon.kill("SIGTERM");
    await exited;
    rmSync(dir, { recursive: true, force: true });
  }
}

test.skipIf(!canMount)("access() on a mount follows the file's mode", () =>
  withDaemon(async (send, mountpoint) => {
    const allowed = (path: string, mode: number) => {
      try {
        accessSync(path, mode);
        return true;
      } catch {
        return false;
      }
    };
    expect(await send({ cmd: "mount", remote: "http://unused.invalid", mountpoint, entries: [] })).toEqual({ ok: true });
    const file = join(mountpoint, "run.sh");
    writeFileSync(file, "#!/bin/sh\n");

    chmodSync(file, 0o644);
    expect(allowed(file, constants.X_OK)).toBe(false);
    expect(allowed(file, constants.R_OK | constants.W_OK)).toBe(true);
    chmodSync(file, 0o755);
    expect(allowed(file, constants.X_OK)).toBe(true);
    chmodSync(file, 0o444);
    expect(allowed(file, constants.W_OK)).toBe(false);
  }), TIMEOUT_MS);

test.skipIf(!canMount)("an update is visible as soon as the daemon replies", async () => {
  const blobs = new Map<string, string>();
  const blob = (text: string) => {
    const hash = createHash("sha256").update(text).digest("hex");
    blobs.set(hash, text);
    return { hash, size: text.length };
  };
  const server = Bun.serve({ port: 0, fetch: (req) => new Response(blobs.get(req.url.split("/").pop()!)) });
  const entry = (path: string, text: string) => {
    const { hash, size } = blob(text);
    return { path, blobId: hash, size, mode: 0o100644 };
  };
  try {
    await withDaemon(async (send, mountpoint) => {
      const at = (name: string) => join(mountpoint, name);
      const entries = [entry("longer", "one\n"), entry("shorter", "one\ntwo\n"), entry("mode", "m\n"), entry("deleted", "d\n")];
      expect(await send({ cmd: "mount", remote: `http://localhost:${server.port}`, mountpoint, entries })).toEqual({ ok: true });
      for (const e of entries) statSync(at(e.path)); // now the kernel has cached the old names, sizes and modes

      const update = {
        deletes: ["deleted"],
        writes: [
          { path: "longer", mode: 0o100644, ...blob("one\ntwo\nthree\n") },
          { path: "shorter", mode: 0o100644, ...blob("1\n") },
          { path: "mode", mode: 0o100755, ...blob("m\n") },
        ],
      };
      expect(await send({ cmd: "update", mountpoint, update })).toEqual({ ok: true });
      // checked first: nothing slow may come between the reply and these
      const seen = {
        deleted: existsSync(at("deleted")),
        mode: statSync(at("mode")).mode & 0o777,
        longerSize: statSync(at("longer")).size,
      };
      expect(seen).toEqual({ deleted: false, mode: 0o755, longerSize: 14 });
      // Bun can't read the mount and serve the download on one thread, so another process reads
      const cat = async (name: string) => new Response(Bun.spawn(["cat", at(name)]).stdout).text();
      expect(await cat("longer")).toBe("one\ntwo\nthree\n");
      expect(await cat("shorter")).toBe("1\n");
    });
  } finally {
    server.stop(true);
  }
}, TIMEOUT_MS);

/** Mounts five folders with one uncommitted file each; more mounts make an early return easier to see. */
async function mountFive(send: Send, base: string) {
  const files: string[] = [];
  for (let i = 0; i < 5; i++) {
    const mountpoint = `${base}${i}`;
    expect(await send({ cmd: "mount", remote: "http://unused.invalid", mountpoint, entries: [] })).toEqual({ ok: true });
    files.push(join(mountpoint, "edit.txt"));
    writeFileSync(files[i]!, `edit ${i}\n`);
  }
  return files;
}

test.skipIf(!canMount)("daemon restart returns with every mount back", () =>
  withDaemon(async (send, mountpoint, cli) => {
    const files = await mountFive(send, mountpoint);
    expect(await cli("daemon", "restart")).toBe(0);
    expect(files.map((f) => existsSync(f))).toEqual(files.map(() => true));
    expect(readFileSync(files[4]!, "utf8")).toBe("edit 4\n");
  }), TIMEOUT_MS);

test.skipIf(!canMount)("daemon stop returns with everything unmounted", () =>
  withDaemon(async (send, mountpoint, cli) => {
    const files = await mountFive(send, mountpoint);
    expect(await cli("daemon", "stop")).toBe(0);
    expect(files.map((f) => existsSync(f))).toEqual(files.map(() => false)); // the empty folders underneath
    expect(await cli("daemon", "restart")).toBe(0); // the edits survive
    expect(files.map((f) => existsSync(f))).toEqual(files.map(() => true));
  }), TIMEOUT_MS);
