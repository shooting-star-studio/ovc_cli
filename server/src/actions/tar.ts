/** A commit's files as a .tar.gz, which is what the checkout step unpacks. */
import { flattenTree, EXEC_MODE } from "@ovc/shared/core/merkle.ts";
import { readCommit, treeLoader } from "../store/history.ts";
import type { RepoStore } from "../store/types.ts";

const enc = new TextEncoder();
const pad = (n: number) => new Uint8Array((512 - (n % 512)) % 512);

function header(name: Uint8Array, size: number, mode: number, type: string) {
  const h = new Uint8Array(512);
  const put = (at: number, text: string) => h.set(enc.encode(text), at);
  const octal = (at: number, len: number, n: number) => put(at, n.toString(8).padStart(len - 1, "0"));
  h.set(name.subarray(0, 100), 0);
  octal(100, 8, mode);
  octal(108, 8, 0);
  octal(116, 8, 0);
  octal(124, 12, size);
  octal(136, 12, 0);
  put(148, "        ");
  put(156, type);
  put(257, "ustar\u000000");
  octal(148, 7, h.reduce((a, b) => a + b, 0));
  return h;
}

// shortcut: built in memory, so a repository bigger than the api's memory limit cannot be checked out; stream it then
export async function sourceArchive(store: RepoStore, commit: string) {
  const files = await flattenTree((await readCommit(store, commit)).treeHash, treeLoader(store));
  const parts: Uint8Array[] = [];
  for (const [path, entry] of files) {
    if (entry.type !== "blob") continue;
    const name = enc.encode(path);
    const data = await store.getRaw(entry.hash);
    if (!data) throw new Error(`missing object for ${path}`);
    // names over 100 bytes go in a GNU long-name record first
    if (name.length > 100) parts.push(header(enc.encode("././@LongLink"), name.length + 1, 0o644, "L"), name, new Uint8Array(1), pad(name.length + 1));
    parts.push(header(name, data.length, entry.mode === EXEC_MODE ? 0o755 : 0o644, "0"), data, pad(data.length));
  }
  parts.push(new Uint8Array(1024));
  return Bun.gzipSync(Buffer.concat(parts));
}
