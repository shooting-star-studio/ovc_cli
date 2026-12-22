#!/usr/bin/env bash
# Pre-pulls every image a Helm release will start onto the nodes that will run it, through kubelet itself,
# BEFORE `helm upgrade`. Pods then start from the node's image cache, so the swap of a Recreate workload is a
# container start, not a download. If an image cannot be pulled this exits non-zero and Helm never runs: the
# running release is untouched.
#
#   prepull-images.sh run <namespace> <run-key> <chart-dir> [helm template args...]
#   prepull-images.sh cleanup <namespace>
#   prepull-images.sh events <namespace>
#
# run      renders the chart (placeholders for secrets are fine: images do not depend on them), plans which node
#          can run which image (nodeSelector, taints and tolerations, Ready/cordon), and starts one short-lived
#          pod per (node, image): nodeName set, IfNotPresent, the pull secret, `true` as command.
# cleanup  deletes every pre-pull pod in the namespace without waiting (a pod stuck in an image pull cannot be
#          cancelled, so it may sit in Terminating for a while; that is harmless).
# events   prints kubelet pull events (Pulling/Pulled/Failed/BackOff) with timings, and pulls still in flight.
#
# Tunables (env): PREPULL_BUDGET_SECONDS=2400 for the whole step, PREPULL_STALL_SECONDS=300 per phase of an
# attempt, PREPULL_RETRIES=3 re-creations per image, PREPULL_POLL_SECONDS=10, PREPULL_PULL_SECRET=registry-pull,
# PREPULL_DRY_RUN=1 to only render the pod manifests with `kubectl create --dry-run=client`.
#
# The pod's command (`true`) may not exist in an image (distroless, scratch). That does not matter: the pod then
# ends in StartError/Error, but only after kubelet pulled the image, and the pulled imageID is what counts.
#
# Kubelet reports no byte progress. "Progress" is therefore the pod's stage: waiting (ContainerCreating) ->
# pulling (kubelet event `Pulling`) -> done (imageID set). An attempt that does not reach the next stage within
# PREPULL_STALL_SECONDS is deleted and recreated. Recreating cannot cancel a pull kubelet already started, so the
# retry may queue behind it; the budget is what guarantees the step ends.
set -euo pipefail

readonly LABEL_KEY='app.kubernetes.io/component'
readonly LABEL_VALUE='ovc-prepull'
readonly BUDGET="${PREPULL_BUDGET_SECONDS:-2400}"
readonly STALL="${PREPULL_STALL_SECONDS:-300}"
readonly RETRIES="${PREPULL_RETRIES:-3}"
readonly POLL="${PREPULL_POLL_SECONDS:-10}"
readonly PULL_SECRET="${PREPULL_PULL_SECRET:-registry-pull}"
readonly DRY_RUN="${PREPULL_DRY_RUN:-0}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
readonly HERE

die() { echo "::error::prepull: $*" >&2; exit 1; }
log() { echo "prepull: $*"; }

pod_manifest() { # name namespace run-key node image tolerations-json secrets-json
  jq -n --arg name "$1" --arg ns "$2" --arg run "$3" --arg node "$4" --arg image "$5" \
    --arg label_key "${LABEL_KEY}" --arg label_val "${LABEL_VALUE}" \
    --argjson tolerations "$6" --argjson secrets "$7" '{
      apiVersion: "v1", kind: "Pod",
      metadata: {name: $name, namespace: $ns, labels: {
        ($label_key): $label_val, "app.kubernetes.io/managed-by": "ci", "prepull/run": $run}},
      spec: {
        nodeName: $node, restartPolicy: "Never", automountServiceAccountToken: false,
        terminationGracePeriodSeconds: 0, imagePullSecrets: $secrets, tolerations: $tolerations,
        containers: [{
          name: "pull", image: $image, imagePullPolicy: "IfNotPresent", command: ["true"],
          resources: {requests: {cpu: "1m", memory: "4Mi"}, limits: {cpu: "100m", memory: "64Mi"}},
          securityContext: {allowPrivilegeEscalation: false, capabilities: {drop: ["ALL"]},
            seccompProfile: {type: "RuntimeDefault"}}}]}}'
}

delete_run_pods() { # namespace
  kubectl -n "$1" delete pods -l "${LABEL_KEY}=${LABEL_VALUE}" --wait=false --ignore-not-found >/dev/null 2>&1 || true
}

print_pull_events() { # namespace
  local events
  events="$(kubectl -n "$1" get events -o json 2>/dev/null)" || { echo "(could not read events)"; return 0; }
  jq -r '
    def ts: (.lastTimestamp // .eventTime // .metadata.creationTimestamp) | sub("\\.[0-9]+"; "");
    def pull: (.reason | IN("Pulling", "Pulled", "ErrImagePull", "ImagePullBackOff"))
      or ((.reason | IN("Failed", "BackOff")) and (.message | test("image|pull"; "i")));
    [.items[] | select(pull)] | sort_by(ts) as $all
    | "== image pull events (last 80) ==",
      ($all[-80:][] | "\(ts)  \(.involvedObject.name)  \(.reason)  \(.message)"),
      "== pulls still in flight ==",
      ([$all[] | select(.reason == "Pulling")] | map(
         . as $p | select(([$all[] | select(.reason == "Pulled" and .involvedObject.name == $p.involvedObject.name)] | length) == 0)
         | "\($p.involvedObject.name)  Pulling since \($p | ts)  (\(now - ($p | ts | fromdateiso8601) | floor)s ago)")[]),
      "== end ==" ' <<<"${events}"
}

# One poll: a TSV row per pre-pull pod: name, phase, imageID, waiting/terminated reason, last event reason.
# Empty fields are "-" because tab is IFS whitespace and `read` would collapse them.
snapshot() { # namespace run-key outfile tmpdir
  local pods events
  pods="$(kubectl -n "$1" get pods -l "${LABEL_KEY}=${LABEL_VALUE},prepull/run=$2" -o json 2>/dev/null)" || return 1
  events="$(kubectl -n "$1" get events --field-selector involvedObject.kind=Pod -o json 2>/dev/null)" || return 1
  printf '%s' "${events}" >"$4/events.json"
  jq -r --slurpfile ev "$4/events.json" '
    def ts: (.lastTimestamp // .eventTime // .metadata.creationTimestamp);
    ($ev[0].items | group_by(.involvedObject.name)
      | map({key: .[0].involvedObject.name, value: (sort_by(ts) | last | .reason)}) | from_entries) as $last
    | .items[] | (.status.containerStatuses[0] // {}) as $c
    | [.metadata.name, (.status.phase // "-"),
       (if ($c.imageID // "") == "" then "-" else $c.imageID end),
       ($c.state.waiting.reason // $c.state.terminated.reason // "-"),
       ($last[.metadata.name] // "-")] | @tsv' <<<"${pods}" >"$3"
}

stage_of() { # phase imageID state-reason last-event -> done|failed|failing|pulling|waiting
  if [ "$2" != "-" ] || [ "$1" = "Succeeded" ]; then echo "done"
  elif [ "$1" = "Failed" ]; then echo "failed"
  elif [ "$3" = "ErrImagePull" ] || [ "$3" = "ImagePullBackOff" ] || [ "$3" = "InvalidImageName" ]; then echo "failing"
  elif [ "$4" = "Pulling" ]; then echo "pulling"
  else echo "waiting"
  fi
}

rank_of() { case "$1" in waiting | failing | failed) echo 0 ;; pulling) echo 1 ;; *) echo 2 ;; esac; }

report_failure() { # namespace run-key
  local name
  echo "::group::prepull failure details"
  for name in $(kubectl -n "$1" get pods -l "${LABEL_KEY}=${LABEL_VALUE},prepull/run=$2" \
    -o 'jsonpath={.items[*].metadata.name}' 2>/dev/null); do
    kubectl -n "$1" describe pod "${name}" 2>&1 | tail -25 || true
  done
  print_pull_events "$1"
  echo "::endgroup::"
}

run_prepull() { # namespace run-key chart-dir [helm args...]
  local ns="$1" run_key="$2" chart="$3" tmp plan secrets t0 i remaining
  shift 3
  if [ "${DRY_RUN}" != "1" ] && ! kubectl get namespace "${ns}" >/dev/null 2>&1; then
    log "namespace ${ns} does not exist yet (first install): nothing is running, nothing to protect; skipping"
    return 0
  fi
  tmp="$(mktemp -d)"
  # Expanded now: `tmp` and `ns` are locals and are gone when the EXIT trap runs.
  # shellcheck disable=SC2064
  trap "rm -rf '${tmp}'; delete_run_pods '${ns}'" EXIT

  helm template prepull-render "${chart}" --namespace "${ns}" "$@" >"${tmp}/render.yaml" \
    || die "helm template failed; the release would not render either"
  kubectl get nodes -o json >"${tmp}/nodes.json" || die "cannot read nodes"
  plan="$(python3 -I "${HERE}/prepull-plan.py" "${tmp}/nodes.json" <"${tmp}/render.yaml")" || die "planning failed"
  [ -n "${plan}" ] || die "the rendered release has no images to pull"

  secrets='[]'
  if kubectl -n "${ns}" get secret "${PULL_SECRET}" >/dev/null 2>&1; then
    secrets="$(jq -cn --arg n "${PULL_SECRET}" '[{name: $n}]')"
  else
    log "warning: secret ${PULL_SECRET} not found in ${ns}; private images will not pull"
  fi

  local -a nodes=() images=() tolerations=() names=() attempt=() started=() rank=() done_=()
  while IFS= read -r line; do
    nodes+=("$(jq -r .node <<<"${line}")")
    images+=("$(jq -r .image <<<"${line}")")
    tolerations+=("$(jq -c .tolerations <<<"${line}")")
  done <<<"${plan}"
  log "${#images[@]} (node, image) pair(s) to pre-pull"

  if [ "${DRY_RUN}" = "1" ]; then
    for i in "${!images[@]}"; do
      pod_manifest "prepull-${run_key}-${i}-a1" "${ns}" "${run_key}" "${nodes[$i]}" "${images[$i]}" \
        "${tolerations[$i]}" "${secrets}" | kubectl create --dry-run=client --validate=false -o yaml -f -
      echo '---'
    done
    return 0
  fi

  delete_run_pods "${ns}" # stale pods of an earlier run of this step
  t0="$(date +%s)"
  for i in "${!images[@]}"; do
    attempt[i]=1; rank[i]=0; done_[i]=0; started[i]="${t0}"
    names[i]="prepull-${run_key}-${i}-a1"
    pod_manifest "${names[$i]}" "${ns}" "${run_key}" "${nodes[$i]}" "${images[$i]}" "${tolerations[$i]}" "${secrets}" \
      | kubectl -n "${ns}" create -f - >/dev/null || die "could not create pod for ${images[$i]}"
    log "started ${names[$i]} on ${nodes[$i]}: ${images[$i]}"
  done

  remaining="${#images[@]}"
  while [ "${remaining}" -gt 0 ]; do
    sleep "${POLL}"
    local now
    now="$(date +%s)"
    if [ $((now - t0)) -gt "${BUDGET}" ]; then
      report_failure "${ns}" "${run_key}"
      die "budget of ${BUDGET}s exhausted with ${remaining} image(s) not pulled; helm was not run"
    fi
    snapshot "${ns}" "${run_key}" "${tmp}/status.tsv" "${tmp}" || { log "snapshot failed, retrying"; continue; }
    for i in "${!images[@]}"; do
      [ "${done_[$i]}" = 1 ] && continue
      local row phase image_id state last stage r
      row="$(awk -F'\t' -v n="${names[$i]}" '$1 == n' "${tmp}/status.tsv")"
      [ -n "${row}" ] || row="${names[$i]}"$'\t-\t-\t-\t-'
      IFS=$'\t' read -r _ phase image_id state last <<<"${row}"
      stage="$(stage_of "${phase}" "${image_id}" "${state}" "${last}")"
      if [ "${stage}" = "done" ]; then
        done_[i]=1; remaining=$((remaining - 1))
        log "ready on ${nodes[$i]} after $((now - t0))s: ${images[$i]} ($(jq -r --arg n "${names[$i]}" \
          '[.items[] | select(.involvedObject.name == $n and .reason == "Pulled")] | last | .message // "no Pulled event"' \
          "${tmp}/events.json" | cut -c1-200))"
        continue
      fi
      r="$(rank_of "${stage}")"
      if [ "${r}" -gt "${rank[$i]}" ]; then rank[i]="${r}"; started[i]="${now}"; fi
      if [ "${stage}" = failed ] || [ $((now - started[i])) -gt "${STALL}" ]; then
        if [ "${attempt[$i]}" -gt "${RETRIES}" ]; then
          report_failure "${ns}" "${run_key}"
          die "${images[$i]} on ${nodes[$i]} did not pull after ${attempt[$i]} attempt(s); helm was not run"
        fi
        log "no progress (${stage}) for ${images[$i]} on ${nodes[$i]}; recreating (attempt $((attempt[i] + 1)))"
        kubectl -n "${ns}" delete pod "${names[$i]}" --wait=false --ignore-not-found >/dev/null 2>&1 || true
        attempt[i]=$((attempt[i] + 1)); rank[i]=0; started[i]="${now}"
        names[i]="prepull-${run_key}-${i}-a${attempt[$i]}"
        pod_manifest "${names[$i]}" "${ns}" "${run_key}" "${nodes[$i]}" "${images[$i]}" "${tolerations[$i]}" "${secrets}" \
          | kubectl -n "${ns}" create -f - >/dev/null || die "could not recreate pod for ${images[$i]}"
      fi
    done
  done
  log "all images are on their nodes ($(( $(date +%s) - t0 ))s)"
}

main() {
  local cmd="${1:-}"
  case "${cmd}" in
    run) [ "$#" -ge 4 ] || die "usage: run <namespace> <run-key> <chart-dir> [helm args...]"; shift; run_prepull "$@" ;;
    cleanup) [ "$#" -eq 2 ] || die "usage: cleanup <namespace>"; delete_run_pods "$2"; log "pre-pull pods deleted from $2" ;;
    events) [ "$#" -eq 2 ] || die "usage: events <namespace>"; print_pull_events "$2" ;;
    *) die "usage: $0 run|cleanup|events ..." ;;
  esac
}

main "$@"
