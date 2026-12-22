#!/usr/bin/env bash
# Builds and pushes every release image in parallel (bounded) on the self-hosted runner.
# Called by the build-push-prod and build-push-dev jobs in .github/workflows/deploy.yml.
#
# One build per Dockerfile: ovc-server (Dockerfile.server) and ovc-web (Dockerfile.web).
# Each image has its own local buildx cache dir, swapped in only after a successful build;
# a cached build that fails is retried once without the cache.
#
# Required env: REGISTRY_PUSH, GITHUB_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT
# Optional env:
#   IMAGE_TAG           image tag to push (default ${GITHUB_SHA}; prod passes the git tag)
#   BUILD_PARALLELISM   max concurrent image builds (default 2)
#   BUILD_TAG_LATEST    1 also pushes :latest (default 1; dev sets 0)
#   BUILD_CACHE_ROOT    per-image cache parent (default ~/.cache/ovc-buildx${BUILD_CACHE_SUFFIX})
#   BUILD_CACHE_SUFFIX  appended to the default cache root (dev uses -dev so its web build keeps its own cache)
#   BUILD_WEB_ARGS      extra `docker buildx build` args for ovc-web only
#   BUILD_RETRY_DELAYS  seconds between attempts (default "5 15 30" = 4 attempts)
#   BUILD_LOG_DIR       where per-image logs go (default a mktemp dir)
#
# Each build writes to its own log file. The main process prints a log as a `::group::` when that
# build finishes, so output never interleaves. Exits non-zero if any build failed. After the first
# failure no new build starts; builds already running finish.
set -euo pipefail

: "${REGISTRY_PUSH:?}" "${GITHUB_SHA:?}" "${GITHUB_RUN_ID:?}" "${GITHUB_RUN_ATTEMPT:?}"
IMAGE_TAG="${IMAGE_TAG:-${GITHUB_SHA}}"
PARALLEL="${BUILD_PARALLELISM:-2}"
TAG_LATEST="${BUILD_TAG_LATEST:-1}"
CACHE_ROOT="${BUILD_CACHE_ROOT:-${HOME}/.cache/ovc-buildx${BUILD_CACHE_SUFFIX:-}}"
WEB_ARGS="${BUILD_WEB_ARGS:-}"
LOG_DIR="${BUILD_LOG_DIR:-$(mktemp -d)}"
read -ra RETRY_DELAYS <<<"${BUILD_RETRY_DELAYS:-5 15 30}"
BUILDER="ovc-buildx-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
SUFFIX="${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
mkdir -p "${LOG_DIR}"

# name dockerfile context
IMAGES=(
  "ovc-server Dockerfile.server ."
  "ovc-web Dockerfile.web ."
)

cleanup() {
  local pids
  pids="$(jobs -rp)"
  # shellcheck disable=SC2086
  [[ -z "${pids}" ]] || kill ${pids} 2>/dev/null || true
  docker buildx rm --force "${BUILDER}" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 143' INT TERM

safe_rm() { rm -rf "$@" 2>/dev/null || true; }

retry() {
  local attempt=1 max=$((${#RETRY_DELAYS[@]} + 1)) delay
  while true; do
    "$@" && return 0
    if (( attempt >= max )); then
      echo "Docker build failed after ${max} attempts." >&2
      return 1
    fi
    delay="${RETRY_DELAYS[attempt - 1]}"
    echo "Docker build attempt ${attempt} failed; retrying in ${delay}s..." >&2
    sleep "${delay}"
    attempt=$((attempt + 1))
  done
}

swap_cache() {
  local cache_dir="$1" cache_new="$2" cache_old="$3"
  safe_rm "${cache_old}"
  if [[ -e "${cache_dir}" ]] && ! mv -T "${cache_dir}" "${cache_old}" 2>/dev/null; then
    echo "::warning::cache target changed, keeping existing"
    safe_rm "${cache_new}"
    return 0
  fi
  if ! mv -T "${cache_new}" "${cache_dir}" 2>/dev/null; then
    echo "::warning::cache swap failed"
    safe_rm "${cache_new}"
    if [[ ! -e "${cache_dir}" && -e "${cache_old}" ]]; then
      mv -T "${cache_old}" "${cache_dir}" 2>/dev/null || true
    else
      safe_rm "${cache_old}"
    fi
    return 0
  fi
  safe_rm "${cache_old}"
}

# Builds one image. Runs in a background subshell; stdout/stderr go to that image's log file.
build_one() {
  local name="$1" file="$2" ctx="$3"
  local cache_dir="${CACHE_ROOT}/${name}"
  local cache_new="${cache_dir}.new-${SUFFIX}" cache_old="${cache_dir}.old-${SUFFIX}"
  local cache_enabled=0 cache_args=() extra=() tags=()

  tags=(-t "${REGISTRY_PUSH}/${name}:${IMAGE_TAG}")
  [[ "${TAG_LATEST}" != 1 ]] || tags+=(-t "${REGISTRY_PUSH}/${name}:latest")
  if [[ "${name}" == ovc-web && -n "${WEB_ARGS}" ]]; then
    read -ra extra <<<"${WEB_ARGS}"
  fi

  if ! mkdir -p "${CACHE_ROOT}" 2>/dev/null; then
    echo "Warning: ${CACHE_ROOT} is unavailable; building without cache." >&2
  else
    cache_enabled=1
    [[ ! -d "${cache_dir}" ]] || cache_args+=(--cache-from "type=local,src=${cache_dir}")
    cache_args+=(--cache-to "type=local,dest=${cache_new},mode=min")
  fi

  safe_rm "${cache_new}"
  if retry docker buildx build --builder "${BUILDER}" --push "${tags[@]}" \
      "${extra[@]}" "${cache_args[@]}" -f "${file}" "${ctx}"; then
    [[ "${cache_enabled}" != 1 ]] || swap_cache "${cache_dir}" "${cache_new}" "${cache_old}"
    return 0
  fi
  [[ "${cache_enabled}" == 1 ]] || return 1
  echo "Warning: cached build failed; retrying ${name} without cache." >&2
  safe_rm "${cache_new}"
  retry docker buildx build --builder "${BUILDER}" --push "${tags[@]}" \
    "${extra[@]}" -f "${file}" "${ctx}"
}

start_build() {
  local name="$1" file="$2" ctx="$3"
  (
    set +e
    start="${SECONDS}"
    build_one "${name}" "${file}" "${ctx}"
    rc=$?
    echo "${rc} $((SECONDS - start))" >"${LOG_DIR}/${name}.status.tmp"
    mv "${LOG_DIR}/${name}.status.tmp" "${LOG_DIR}/${name}.status"
    exit "${rc}"
  ) >"${LOG_DIR}/${name}.log" 2>&1 &
}

FAILED=()
STARTED=()
REPORTED=" "

# Prints the log of every build that has finished and was not printed yet.
report_finished() {
  local spec name rc secs
  for spec in "${IMAGES[@]}"; do
    name="${spec%% *}"
    [[ "${REPORTED}" != *" ${name} "* && -f "${LOG_DIR}/${name}.status" ]] || continue
    read -r rc secs <"${LOG_DIR}/${name}.status"
    REPORTED+="${name} "
    if [[ "${rc}" == 0 ]]; then
      echo "::group::build ${name} (ok, ${secs}s)"
      cat "${LOG_DIR}/${name}.log"
      echo "::endgroup::"
    else
      FAILED+=("${name}")
      echo "::group::build ${name} (FAILED, ${secs}s)"
      cat "${LOG_DIR}/${name}.log"
      echo "::endgroup::"
      echo "::error::build ${name} failed; last lines:"
      tail -n 40 "${LOG_DIR}/${name}.log"
    fi
  done
}

# A fresh docker-container builder keeps BuildKit isolated from the runner's default Docker snapshot
# store, which has a corrupted parent layer. All parallel builds share this one builder.
docker buildx create --name "${BUILDER}" --driver docker-container \
  --driver-opt network=host --use
docker buildx inspect --bootstrap

for spec in "${IMAGES[@]}"; do
  while (( $(jobs -rp | wc -l) >= PARALLEL )); do
    wait -n || true
    report_finished
  done
  report_finished
  if (( ${#FAILED[@]} > 0 )); then
    echo "Skipping remaining builds after failure of: ${FAILED[*]}" >&2
    break
  fi
  # shellcheck disable=SC2086
  start_build ${spec}
  STARTED+=("${spec%% *}")
done

while [[ -n "$(jobs -rp)" ]]; do
  wait -n || true
  report_finished
done
report_finished

# A build killed before it wrote its status file would otherwise look like success.
for name in "${STARTED[@]}"; do
  [[ -f "${LOG_DIR}/${name}.status" ]] || FAILED+=("${name} (no status)")
done

if (( ${#FAILED[@]} > 0 )); then
  echo "::error::image builds failed: ${FAILED[*]}"
  exit 1
fi
echo "All images built and pushed for ${IMAGE_TAG}."
