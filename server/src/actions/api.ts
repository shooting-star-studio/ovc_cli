/** `/<owner>/<repo>/api/actions...`: what the web shows and does. Access is checked before these run. */
import { ObjectId } from "mongodb";
import type { Actions, RunContext, RunDoc } from "./service.ts";
import { parseWorkflow, needsOf } from "./workflow.ts";

const RUNS_PAGE = 50;
const MAX_LOG_BYTES = 2 * 1024 * 1024;

const summary = ({ _id, source, repo, ...run }: RunDoc) => run;

export async function actionsApi(actions: Actions, ctx: RunContext, req: Request, url: URL, path: string) {
  const fail = (error: string, status = 400) => Response.json({ error }, { status });
  const body = req.method === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, any>) : {};
  const findRun = async (number: unknown) => actions.runs.findOne({ repo: ctx.repo, number: Number(number) });

  if (path === "/api/actions") {
    const runs = await actions.runs.find({ repo: ctx.repo }).sort({ number: -1 }).limit(RUNS_PAGE).toArray();
    const branch = url.searchParams.get("branch") || (await ctx.store.defaultBranch()) || "main";
    const head = await ctx.store.getRef(branch);
    const workflows = (head ? await actions.workflowsAt(ctx.store, head) : []).map(([file, source]) => {
      try {
        const wf = parseWorkflow(source);
        return {
          path: file, name: wf.name ?? file.split("/").pop(),
          on: Object.keys(wf.on), inputs: wf.on.workflow_dispatch?.inputs ?? {}, error: null,
        };
      } catch (e) {
        return { path: file, name: file.split("/").pop(), on: [], inputs: {}, error: (e as Error).message };
      }
    });
    return Response.json({ enabled: await actions.enabled(ctx.repo), branch, workflows, runs: runs.map(summary) });
  }

  if (path === "/api/actions/enable") {
    await actions.setEnabled(ctx.repo, body.enabled === true);
    return Response.json({ enabled: body.enabled === true });
  }
  if (path === "/api/actions/dispatch") {
    if (!(await actions.enabled(ctx.repo))) return fail("Actions is not enabled for this repository", 409);
    const run = await actions.dispatch(ctx, String(body.workflow), String(body.branch || "main"), body.inputs ?? {});
    return Response.json(summary(run), { status: 201 });
  }

  const run = await findRun(req.method === "POST" ? body.number : url.searchParams.get("number"));
  if (!run) return fail("no such run", 404);
  if (path === "/api/actions/cancel") {
    await actions.cancel(run);
    return Response.json({ ok: true });
  }
  if (path === "/api/actions/rerun") {
    if (!(await actions.enabled(ctx.repo))) return fail("Actions is not enabled for this repository", 409);
    return Response.json(summary(await actions.rerun(ctx, run)), { status: 201 });
  }
  if (path === "/api/actions/run") {
    // in the order the file lists them; a broken file has no jobs
    const defs = run.error ? {} : parseWorkflow(run.source).jobs;
    const order = Object.keys(defs);
    const jobs = (await actions.jobs.find({ run: run._id }).sort({ _id: 1 }).toArray())
      .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
    return Response.json({
      run: summary(run),
      jobs: jobs.map((j) => ({
        id: j._id.toHexString(), key: j.key, needs: needsOf(defs[j.key]!), name: j.name, status: j.status, conclusion: j.conclusion,
        startedAt: j.startedAt, finishedAt: j.finishedAt, steps: j.steps.sort((a, b) => a.number - b.number),
      })),
    });
  }
  if (path === "/api/actions/log") {
    const id = url.searchParams.get("job") ?? "";
    const job = ObjectId.isValid(id) ? await actions.jobs.findOne({ _id: new ObjectId(id), run: run._id }) : null;
    if (!job) return fail("no such job", 404);
    const steps: Record<string, string> = {};
    let size = 0;
    let truncated = false;
    for await (const chunk of actions.logs.find({ job: job._id }).sort({ _id: 1 })) {
      if ((size += chunk.text.length) > MAX_LOG_BYTES) {
        truncated = true;
        break;
      }
      steps[chunk.step] = (steps[chunk.step] ?? "") + chunk.text;
    }
    return Response.json({ steps, truncated });
  }
  return fail("not found", 404);
}
