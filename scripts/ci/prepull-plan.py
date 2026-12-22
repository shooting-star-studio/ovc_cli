#!/usr/bin/env python3
"""Plans a pre-pull: which image must be on which node before a Helm release starts its pods.

usage: prepull-plan.py NODES_JSON < rendered-manifest.yaml

NODES_JSON is the output of `kubectl get nodes -o json`. The manifest is the rendered release (`helm template`).
For every pod template (Deployment, StatefulSet, DaemonSet, Job, CronJob, Pod) and every one of its images,
the nodes the scheduler could place that pod on are computed from the node's Ready condition, cordon flag,
labels against nodeSelector, and NoSchedule/NoExecute taints against the pod's tolerations. A pre-pull pod uses
`nodeName`, which skips the scheduler, so these rules must be applied here.

Prints one JSON object per line: {"node": ..., "image": ..., "tolerations": [...]}, one per (node, image).
"""
import json
import sys

import yaml

WORKLOADS = {"Deployment", "StatefulSet", "DaemonSet", "Job", "CronJob", "Pod"}


def pod_spec(doc):
    spec = doc.get("spec") or {}
    if doc["kind"] == "Pod":
        return spec
    if doc["kind"] == "CronJob":
        spec = (spec.get("jobTemplate") or {}).get("spec") or {}
    return (spec.get("template") or {}).get("spec") or None


def tolerates(tolerations, taint):
    for tol in tolerations:
        if tol.get("effect") not in (None, "", taint.get("effect")):
            continue
        key = tol.get("key") or ""
        if key and key != taint.get("key"):
            continue
        op = tol.get("operator") or "Equal"
        if op == "Exists" or (op == "Equal" and tol.get("value", "") == taint.get("value", "")):
            return True
    return False


def node_can_run(node, spec):
    status = node.get("status") or {}
    ready = any(c.get("type") == "Ready" and c.get("status") == "True" for c in status.get("conditions") or [])
    if not ready or (node.get("spec") or {}).get("unschedulable"):
        return False
    labels = (node.get("metadata") or {}).get("labels") or {}
    if any(labels.get(k) != v for k, v in (spec.get("nodeSelector") or {}).items()):
        return False
    tolerations = spec.get("tolerations") or []
    for taint in (node.get("spec") or {}).get("taints") or []:
        if taint.get("effect") in ("NoSchedule", "NoExecute") and not tolerates(tolerations, taint):
            return False
    return True


def load_manifest():
    try:
        return [d for d in yaml.safe_load_all(sys.stdin) if isinstance(d, dict)]
    except yaml.YAMLError as err:
        # The manifest holds Secrets; never echo the parser's context snippet.
        sys.exit(f"prepull-plan: rendered manifest is not valid YAML ({type(err).__name__})")


def main() -> int:
    with open(sys.argv[1], encoding="utf-8") as handle:
        nodes = json.load(handle).get("items") or []
    seen = set()
    for doc in load_manifest():
        spec = pod_spec(doc) if doc.get("kind") in WORKLOADS else None
        if not spec:
            continue
        images = [c.get("image") for c in (spec.get("initContainers") or []) + (spec.get("containers") or [])]
        for node in nodes:
            if not node_can_run(node, spec):
                continue
            name = node["metadata"]["name"]
            for image in filter(None, images):
                if (name, image) not in seen:
                    seen.add((name, image))
                    print(json.dumps({"node": name, "image": image, "tolerations": spec.get("tolerations") or []}, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
