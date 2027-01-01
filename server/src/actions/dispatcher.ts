/**
 * Gives every queued job its own single-use runner container. Kept apart from the api on purpose:
 * it can start containers, the api faces the network.
 *   OVC_URL=http://localhost:3000 OVC_ACTIONS_DISPATCH_SECRET=... bun src/actions/dispatcher.ts
 */
// shortcut: Docker only; a k8s pod per job replaces `runJob` when this is deployed
const url = (process.env.OVC_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const secret = process.env.OVC_ACTIONS_DISPATCH_SECRET;
const image = process.env.OVC_RUNNER_IMAGE ?? "ghcr.io/actions/actions-runner:2.339.1";
const capacity = Number(process.env.OVC_RUNNER_CAPACITY || 2);
if (!secret) throw new Error("OVC_ACTIONS_DISPATCH_SECRET is required");

export {}; // a module, for top-level await

let running = 0;

async function runJob(job: { jobId: string; secret: string; jitconfig: string }) {
  const name = `ovc-job-${job.jobId}`;
  console.log(`starting ${name}`);
  const proc = Bun.spawn(
    ["docker", "run", "--rm", "--name", name, "--add-host=host.docker.internal:host-gateway",
      "--cpus=2", "--memory=4g", "--pids-limit=1024", image, "./run.sh", "--jitconfig", job.jitconfig],
    { stdout: "ignore", stderr: "inherit" },
  );
  console.log(`${name} exited with ${await proc.exited}`);
  // a no-op when the runner reported its result; otherwise the job would stay running
  await fetch(`${url}/_actions/${job.secret}/abandon`, { method: "POST" }).catch((e) => console.error(e.message));
}

console.log(`dispatching jobs from ${url} to ${image}, ${capacity} at a time`);
for (;;) {
  let claimed = false;
  if (running < capacity) {
    try {
      const res = await fetch(`${url}/_actions/claim`, { method: "POST", headers: { "x-ovc-dispatch-secret": secret } });
      if (res.status === 200) {
        claimed = true;
        running++;
        void runJob((await res.json()) as Parameters<typeof runJob>[0]).finally(() => running--);
      } else if (res.status !== 204) console.error(`claim failed: ${res.status}`);
    } catch (e) {
      console.error(`claim failed: ${(e as Error).message}`);
    }
  }
  if (!claimed) await Bun.sleep(2000);
}
