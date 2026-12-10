import { homedir } from "node:os";
import { join } from "node:path";

// Running from source (ovc-dev: bun src/cli/cli.ts, node src/daemon.ts) keeps its own state in ~/.ovc-dev, so it
// never shares a daemon or mounts with an installed release, which uses ~/.ovc. OVC_HOME overrides both.
// A release is bundled into .js (daemon) or a compiled binary (CLI), so its module URL doesn't end in .ts.
export const FROM_SOURCE = import.meta.url.endsWith(".ts");
export const RELEASE_DIR = join(homedir(), ".ovc");
export const OVC_DIR = process.env.OVC_HOME || (FROM_SOURCE ? join(homedir(), ".ovc-dev") : RELEASE_DIR);
