// What ovc-ai may look at: the files of the commit under review, read only.

import { diffTrees, findBlobHash } from "@ovc/shared/core/diff.ts";
import { treeLoader } from "../store/history.ts";
import type { RepoStore } from "../store/types.ts";
import type { ToolSpec } from "./providers.ts";

const MAX_FILE_BYTES = 512 * 1024;
const MAX_LINES = 400;
const MAX_LISTED = 1000;
const MAX_SEARCHED = 500;
const MAX_HITS = 50;

/** Files that usually hold credentials: their content is never sent to a model. */
export const isSensitive = (path: string) =>
  /(^|\/)(\.env[^/]*|id_(rsa|ed25519|ecdsa)[^/]*|\.npmrc|\.netrc|credentials[^/]*\.json)$|\.(pem|key|p12|pfx)$/i.test(path);

const str = (input: unknown, key: string) => {
  const v = (input as Record<string, unknown> | null)?.[key];
  return typeof v === "string" ? v : "";
};

export async function repoTools(store: RepoStore, treeHash: string) {
  const load = treeLoader(store);
  const paths = (await diffTrees(null, treeHash, load)).map((c) => c.path).filter((p) => !isSensitive(p));
  const known = new Set(paths);

  /** A file's lines, or null when it is binary or too large. */
  async function lines(path: string): Promise<string[] | null> {
    const hash = await findBlobHash(treeHash, path, load);
    const raw = hash ? await store.getRaw(hash) : null;
    if (!raw || raw.byteLength > MAX_FILE_BYTES || raw.subarray(0, 8000).includes(0)) return null;
    return new TextDecoder().decode(raw).split("\n");
  }

  const specs: ToolSpec[] = [
    {
      name: "list_files",
      description: "List the repository's files at the reviewed commit, optionally under a path prefix.",
      parameters: { type: "object", properties: { prefix: { type: "string" } }, required: [] },
    },
    {
      name: "read_file",
      description: `Read a file at the reviewed commit, with line numbers. At most ${MAX_LINES} lines from start_line.`,
      parameters: { type: "object", properties: { path: { type: "string" }, start_line: { type: "integer" } }, required: ["path"] },
    },
    {
      name: "search_code",
      description: "Find lines containing a literal string across the repository, e.g. to see who calls a function.",
      parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
    },
  ];

  /** Runs one tool; throws with a message for the model. */
  async function run(name: string, input: unknown): Promise<string> {
    if (name === "list_files") {
      const hits = paths.filter((p) => p.startsWith(str(input, "prefix")));
      const more = hits.length > MAX_LISTED ? `\n... ${hits.length - MAX_LISTED} more` : "";
      return hits.slice(0, MAX_LISTED).join("\n") + more || "no files";
    }
    if (name === "read_file") {
      const path = str(input, "path");
      if (!known.has(path)) throw new Error(`no such readable file: ${path}`);
      const all = await lines(path);
      if (!all) throw new Error(`${path} is binary or too large to read`);
      const from = Math.max(1, Number((input as { start_line?: unknown }).start_line) || 1);
      const shown = all.slice(from - 1, from - 1 + MAX_LINES).map((l, i) => `${from + i}: ${l}`);
      const left = all.length - (from - 1) - shown.length;
      return shown.join("\n") + (left > 0 ? `\n... ${left} more lines` : "");
    }
    if (name === "search_code") {
      const query = str(input, "query");
      if (!query) throw new Error("query is required");
      const hits: string[] = [];
      for (const path of paths.slice(0, MAX_SEARCHED)) {
        for (const [i, line] of ((await lines(path)) ?? []).entries()) {
          if (line.includes(query)) hits.push(`${path}:${i + 1}: ${line.trim().slice(0, 200)}`);
          if (hits.length >= MAX_HITS) return hits.join("\n");
        }
      }
      return hits.join("\n") || "no matches";
    }
    throw new Error(`unknown tool: ${name}`);
  }

  return { specs, run };
}
