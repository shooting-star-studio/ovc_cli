#!/usr/bin/env bash
# Run the whole stack locally: MongoDB + MinIO (Docker), the API and the web app.
# Usage: ./dev.sh        Ctrl+C stops the API and the web app; the containers keep running.
# Override ports with API_PORT / WEB_PORT, the database with MONGO_DB.
set -euo pipefail
cd "$(dirname "$0")"

API_PORT=${API_PORT:-3000}
WEB_PORT=${WEB_PORT:-3001}
API_URL=http://localhost:$API_PORT

die() { echo "error: $*" >&2; exit 1; }

for cmd in docker bun npm curl lsof; do command -v "$cmd" >/dev/null || die "$cmd is not installed"; done
docker info >/dev/null 2>&1 || die "Docker is not running"
for port in "$API_PORT" "$WEB_PORT"; do
  ! lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null || die "port $port is in use"
done

[ -d node_modules ] || bun install
[ -d web/node_modules ] || (cd web && npm ci)

# start the container, creating it on first use
container() {
  local name=$1; shift
  docker start "$name" >/dev/null 2>&1 || docker run -d --name "$name" "$@" >/dev/null
}
container ovc-mongo -p 127.0.0.1:27017:27017 -v ovc-mongo-data:/data/db mongo:7
container ovc-minio -p 127.0.0.1:9000:9000 -v ovc-minio-data:/data \
  -e MINIO_ROOT_USER=ovclocal -e MINIO_ROOT_PASSWORD=ovclocal-dev-only pgsty/minio:latest server /data

wait_for() {
  local what=$1; shift
  for _ in $(seq 60); do "$@" >/dev/null 2>&1 && return; sleep 1; done
  die "$what did not become ready"
}
wait_for MongoDB docker exec ovc-mongo mongosh --quiet --eval 'db.adminCommand({ping:1})'
wait_for MinIO curl -sf http://127.0.0.1:9000/minio/health/live
docker exec ovc-minio mkdir -p /data/ovc-local # creates the bucket

pids=()
stop() { [ ${#pids[@]} -eq 0 ] || kill "${pids[@]}" 2>/dev/null || true; wait; }
trap stop EXIT
trap 'exit 0' INT TERM

(
  cd server
  export PORT=$API_PORT OVC_STORE=cloud OVC_SIGNUP=open OVC_PROXY_SECRET=local-dev OVC_SECRETS_KEY=local-dev-secrets-key OVC_AI_ALLOW_PRIVATE_URLS=1 \
    MONGO_URL='mongodb://127.0.0.1:27017/?directConnection=true' MONGO_DB=${MONGO_DB:-ovc_local} \
    S3_ENDPOINT=http://127.0.0.1:9000 S3_BUCKET=ovc-local \
    S3_ACCESS_KEY_ID=ovclocal S3_SECRET_ACCESS_KEY=ovclocal-dev-only \
    OVC_ACTIONS_DISPATCH_SECRET=local-dispatch
  exec bun src/index.ts
) &
pids+=($!)
wait_for API curl -sf "$API_URL/healthz"

# Actions: one runner container per queued job. The image is pulled on the first job.
(
  cd server
  OVC_URL=$API_URL OVC_ACTIONS_DISPATCH_SECRET=local-dispatch exec bun src/actions/dispatcher.ts
) &
pids+=($!)

(
  cd web
  export PORT=$WEB_PORT OVC_API_INTERNAL_URL=$API_URL OVC_PUBLIC_API_URL=$API_URL OVC_PROXY_SECRET=local-dev
  exec node_modules/.bin/next dev
) &
pids+=($!)

echo
echo "Web: http://localhost:$WEB_PORT    API: $API_URL    (Ctrl+C to stop)"
echo

# macOS ships bash 3.2 (no wait -n): stop everything as soon as either one exits
while kill -0 "${pids[0]}" 2>/dev/null && kill -0 "${pids[2]}" 2>/dev/null; do sleep 1; done
die "a server exited; see its output above"
