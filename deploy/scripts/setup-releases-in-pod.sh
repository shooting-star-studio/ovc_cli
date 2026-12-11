#!/usr/bin/env bash
# One-time setup of the public release bucket on the shared MinIO (namespace `registry`), run ON THE
# VPS by the MinIO admin. Like setup-silo-in-pod.sh, it uses mc inside the minio-0 pod, so the root
# credentials never leave the pod and are never printed. Idempotent: skips the user if its Secret exists.
#
#   .claude/skills/vps/scripts/copy.sh up deploy/scripts/setup-releases-in-pod.sh /root/
#   .claude/skills/vps/scripts/run.sh 'bash /root/setup-releases-in-pod.sh; rm -f /root/setup-releases-in-pod.sh'
#
# Creates:
#   - bucket ovc-releases (hard quota 10GiB), anonymous download (GetObject only, no listing):
#     the chart's `releases` Ingress serves it as https://<web host>/install.sh and /releases/...
#   - user ovc-releases that may only write to ovc-releases/*
#   - Secret ovc-releases (S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY) in namespace ovc-server-prod,
#     read over SSH by deploy/scripts/publish-release.sh in the release workflow
set -euo pipefail
M=(kubectl -n registry exec -i minio-0 --)
BUCKET=ovc-releases
QUOTA="${QUOTA:-10GiB}"
NS=ovc-server-prod

"${M[@]}" sh -c 'mc alias set ovcadm http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null'
trap '"${M[@]}" mc alias rm ovcadm >/dev/null 2>&1 || true' EXIT
"${M[@]}" mc mb --ignore-existing "ovcadm/$BUCKET"
"${M[@]}" mc quota set "ovcadm/$BUCKET" --size "$QUOTA"
# Anonymous GetObject only: no listing, no writes.
"${M[@]}" sh -c "cat > /tmp/ovc-releases-anon.json" <<JSON
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::$BUCKET/*"]}
]}
JSON
"${M[@]}" mc anonymous set-json /tmp/ovc-releases-anon.json "ovcadm/$BUCKET" >/dev/null
"${M[@]}" rm -f /tmp/ovc-releases-anon.json

kubectl get namespace "$NS" >/dev/null 2>&1 || kubectl create namespace "$NS"
if kubectl -n "$NS" get secret ovc-releases >/dev/null 2>&1; then
  echo "$NS: Secret ovc-releases exists, skipping the user"
else
  "${M[@]}" sh -c "cat > /tmp/ovc-releases-policy.json" <<JSON
{"Version":"2012-10-17","Statement":[
 {"Effect":"Allow","Action":["s3:GetBucketLocation","s3:ListBucket"],"Resource":["arn:aws:s3:::$BUCKET"]},
 {"Effect":"Allow","Action":["s3:GetObject","s3:PutObject","s3:DeleteObject","s3:AbortMultipartUpload","s3:ListMultipartUploadParts"],"Resource":["arn:aws:s3:::$BUCKET/*"]}
]}
JSON
  "${M[@]}" mc admin policy create ovcadm ovc-releases /tmp/ovc-releases-policy.json >/dev/null
  "${M[@]}" rm -f /tmp/ovc-releases-policy.json
  SECRET="$(openssl rand -hex 24)"
  "${M[@]}" mc admin user add ovcadm ovc-releases "$SECRET" >/dev/null
  "${M[@]}" mc admin policy attach ovcadm ovc-releases --user ovc-releases >/dev/null 2>&1 || true
  kubectl -n "$NS" create secret generic ovc-releases \
    --from-literal=S3_ACCESS_KEY_ID=ovc-releases --from-literal=S3_SECRET_ACCESS_KEY="$SECRET" >/dev/null
  unset SECRET
  echo "$NS: user ovc-releases and Secret ovc-releases created"
fi

"${M[@]}" mc quota info "ovcadm/$BUCKET"
"${M[@]}" mc anonymous get "ovcadm/$BUCKET"
