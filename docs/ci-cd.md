# CI/CD

Workflow: [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml). Tests run on GitHub-hosted runners; image builds, registry pushes, pre-pulls, and Helm deploys run on a self-hosted runner on the VPS (`[self-hosted, ovc-vps]`).

| Event | Jobs |
|---|---|
| Pull request | `client`, `server`, `web`, `chart` (tests only) |
| Push to `main` (merging a PR) | tests + `build-push-dev` (parallel) → `deploy-dev`, image tag = full commit SHA (`${GITHUB_SHA}`), no `:latest` |
| Push a tag `v*` (e.g. `v0.3.0`) | tests + `build-push-prod` (parallel) → `deploy-prod`, image tag = git tag (slashes replaced with `-`), also pushes `:latest`. Tag must be on `main`. |
| Actions → deploy → Run workflow | tests + `build-push-dev` (parallel) → `deploy-dev` (re-runs checks; skips deploy if the same SHA is already live) |

So a commit reaches dev when it is merged, and prod only when you tag it.
A GitHub release (`release.yml`) creates a `v*` tag too, so publishing a CLI release also deploys prod.

What each test job checks:

- **client**: `bun check` and `bun test`, with libfuse so the mount tests build fuse-native. It also imports the daemon's modules under Node, because Node is stricter than Bun about import cycles.
- **server**: `bun test` against a throwaway MongoDB and MinIO started inside the job.
- **web**: `npm ci`, `tsc --noEmit` and `next build`.
- **chart**: `helm lint` and `helm template` with the dev and prod values.

What the build and deploy jobs do (`scripts/ci/`):

- **build-push-dev / build-push-prod**: build `ovc-server` and `ovc-web` with Docker Buildx and a persistent cache (`~/.cache/ovc-buildx-dev` for dev, `~/.cache/ovc-buildx` for prod), push to `localhost:30500`, and verify the pushed tags via the registry HTTP API.
- **deploy-dev / deploy-prod**: skip if the live `deploy/ovc-api` already runs the target tag (still runs public endpoint checks), ensure `registry-pull` secret exists, verify `ovc-silo` secret exists, pre-pull release images onto their nodes (`scripts/ci/prepull-images.sh`), run `helm upgrade --install --atomic --wait --timeout 20m` (release name matches namespace: `ovc-server-dev` / `ovc-server-prod`), and verify rollout + in-pod `/healthz` and `/login`.
- Concurrency: `deploy-dev` and `deploy-prod` both use `cancel-in-progress: false` and clean up orphaned `pending-*` Helm secrets before upgrading (so a cancelled `main` run can never leave dev or prod stuck in `pending-upgrade`).

Pull requests from forks get no secrets and never deploy. Manual SSH deploys remain available via [`.claude/skills/vps/scripts/deploy.sh`](../.claude/skills/vps/scripts/deploy.sh).

## One-time setup: self-hosted runner

Prerequisites on the VPS: Docker (running), `kubectl` configured for the cluster, `helm`, and Python 3 with system-wide PyYAML (`sudo apt-get install -y python3-yaml`, because `scripts/ci/prepull-images.sh` runs `python3 -I prepull-plan.py` which ignores user site-packages).

1. Download and extract the GitHub Actions runner:

   ```bash
   mkdir -p ~/actions-runner && cd ~/actions-runner
   curl -o actions-runner-linux-x64-2.321.0.tar.gz \
     -L https://github.com/actions/runner/releases/download/v2.321.0/actions-runner-linux-x64-2.321.0.tar.gz
   tar xzf ./actions-runner-linux-x64-2.321.0.tar.gz
   ```

2. Configure the runner with labels `self-hosted,ovc-vps` (get `<REGISTRATION_TOKEN>` from repo **Settings → Actions → Runners → New self-hosted runner**):

   ```bash
   ./config.sh \
     --url https://github.com/shooting-star-studio/ovc_cli \
     --token <REGISTRATION_TOKEN> \
     --name ovc-vps-runner-1 \
     --labels self-hosted,ovc-vps \
     --work _work
   ```

3. Install and start as a systemd service:

   ```bash
   sudo ./svc.sh install
   sudo ./svc.sh start
   sudo ./svc.sh status
   ```

4. Confirm the runner appears as **Idle** in GitHub **Settings → Actions → Runners**.

## Secrets and variables

### Required for `deploy.yml`

- `REGISTRY_USERNAME` — registry user for `localhost:30500` (and `registry-pull` secret creation).
- `REGISTRY_PASSWORD` — registry password.
- Optional variable: `BUILD_PARALLELISM` (defaults to `2`).

### No longer used by `deploy.yml`

The deploy workflow no longer uses SSH, so these are unused by `deploy.yml`:

- Secrets: `REGISTRY_SSH_KEY`, `REGISTRY_KNOWN_HOSTS`, `REGISTRY_HOST`, `REGISTRY_USER`
- Variable: `REGISTRY_PORT`

> **Note:** [`.github/workflows/release.yml`](../.github/workflows/release.yml) still uses these SSH secrets and `REGISTRY_PORT` to publish CLI releases to SILO (`deploy/scripts/publish-release.sh`). Do not delete them until `release.yml` is migrated off SSH.

### Environments

GitHub creates `dev` and `prod` automatically on first deploy. To create them ahead of time:

```bash
gh api -X PUT repos/shooting-star-studio/ovc_cli/environments/dev >/dev/null
gh api -X PUT repos/shooting-star-studio/ovc_cli/environments/prod >/dev/null
```

Optional, for a second gate before prod: **Settings → Environments → `prod` → Required reviewers**.

### After the first prod deploy

Prod has sign-up closed. Create the first account inside an api pod, then type the password when asked:

```bash
.claude/skills/vps/scripts/run.sh 'kubectl -n ovc-server-prod exec -it deploy/ovc-api -c api -- bun server/src/admin.ts create-user <username> <email>'
```

## Verification

1. **Scripts locally on the VPS (as the runner user):**
   - Log in to `localhost:30500` with `docker login --password-stdin`.
   - Run `REGISTRY_PUSH=localhost:30500 GITHUB_SHA=$(git rev-parse HEAD) GITHUB_RUN_ID=test-001 GITHUB_RUN_ATTEMPT=1 scripts/ci/build-images.sh` and confirm tags exist via `/v2/ovc-server/tags/list` and `/v2/ovc-web/tags/list`.
   - Run `PREPULL_DRY_RUN=1 scripts/ci/prepull-images.sh run ovc-server-dev test-run-001 deploy/helm/ovc-server -f deploy/helm/ovc-server/values-dev.yaml --set-string api.image.tag=$(git rev-parse HEAD) --set-string web.image.tag=$(git rev-parse HEAD)` to confirm rendered pre-pull pods without creating them.
2. **Pull request:** confirm only `client`, `server`, `web`, and `chart` run; build/deploy jobs stay skipped.
3. **Dev deploy (merge to `main`):** confirm `build-push-dev` and `deploy-dev` run on `[self-hosted, ovc-vps]`, `deploy/ovc-api` runs `<registry>/ovc-server:<SHA>`, and `https://ovc-api-dev.shootingstarslab.tech/healthz` + `https://ovc-dev.shootingstarslab.tech/login` return 200.
4. **Deploy guard:** re-run the workflow on the same commit and confirm `deploy-dev` skips pre-pull/Helm while still running public checks.
5. **Prod deploy (tag `v*` on `main`):** confirm `build-push-prod` pushes `<tag>` and `:latest`, the tag-on-main check passes, `deploy/ovc-api` in `ovc-server-prod` runs `<registry>/ovc-server:<tag>`, and prod endpoints return 200.
6. **Cache growth:** periodically check `du -sh ~/.cache/ovc-buildx*` on the VPS.

## Day to day

- **Dev:** merge a PR into `main`. Dev updates by itself.
- **Prod:** check the change on dev, then tag that commit on `main` and push the tag:
  ```bash
  git switch main && git pull && git tag v0.3.0 && git push origin v0.3.0
  ```
  The run shows under Actions → deploy. If a test fails, nothing is deployed.
- **Re-run checks (skips deploy if same SHA is live):** Actions → deploy → Run workflow.
- **Roll back:**
  ```bash
  .claude/skills/vps/scripts/rollback.sh prod
  ```
  (or `dev`), or rerun an older tag's deploy job.

## Security notes

- Anyone who can merge to `main` or push a `v*` tag triggers jobs on the self-hosted VPS runner (which has Docker, `kubectl`, and `helm` access). Protect `main` (require a pull request) and limit who may create `v*` tags (**Settings → Rules → Rulesets → tag rule**).
- Never commit `.env`; `.gitignore` already excludes it.

## CLI releases on SILO

Publishing a GitHub release runs [`.github/workflows/release.yml`](../.github/workflows/release.yml). After it attaches the files to the GitHub release, it runs [`deploy/scripts/publish-release.sh`](../deploy/scripts/publish-release.sh) over SSH, which copies the same files into the public MinIO bucket `ovc-releases`:

| Object | Served as | Updated by |
|---|---|---|
| `releases/<tag>/*` (archives, `SHA256SUMS`, installers) | `https://ovc.shootingstarslab.tech/releases/<tag>/<file>` | every release |
| `releases/beta` (text: newest tag) | `/releases/beta` | every release, pre-releases included |
| `releases/latest` (text: newest tag) | `/releases/latest` | releases that aren't pre-releases |
| `install.sh`, `install.ps1` | `/install.sh`, `/install.ps1` | releases that aren't pre-releases |

The installers read `releases/latest` (or `beta`, or use `--version`) and download from `releases/<tag>/`. The `releases` Ingress in the chart serves these paths straight from the bucket; it is on in the dev release only (`values-dev.yaml`) and answers for both `ovc.shootingstarslab.tech` and `ovc-dev.shootingstarslab.tech`, so it works before prod is deployed. Keep `releases.enabled` off in prod. The web page `/install` shows the `curl` or `irm` command for the visitor's system.

One-time setup, by the MinIO admin on the VPS. It creates the bucket (anonymous GetObject only, 10GiB quota), a user that can write only to it, and Secret `ovc-releases` in `ovc-server-prod` that the workflow reads:

```bash
.claude/skills/vps/scripts/copy.sh up deploy/scripts/setup-releases-in-pod.sh /root/
.claude/skills/vps/scripts/run.sh 'bash /root/setup-releases-in-pod.sh; rm -f /root/setup-releases-in-pod.sh'
```

Then deploy dev (merge to `main`) so the Ingress exists. The workflow uses the `REGISTRY_SSH_*` secrets and `REGISTRY_PORT` variable.
