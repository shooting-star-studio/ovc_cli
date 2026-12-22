#!/usr/bin/env bash
# Creates or updates the image pull secret of a release namespace from the CI registry credentials, so the secret
# is repo-managed instead of a one-off `kubectl create secret` on the server.
#
#   REGISTRY_USERNAME=... REGISTRY_PASSWORD=... ensure-pull-secret.sh <namespace> <secret-name> <host> [<host>...]
#
# Merges into the existing secret: every host given gets (or refreshes) an auth entry, and entries for hosts not
# listed (for example a legacy one) are kept. The password is never printed or placed in argv.
set -euo pipefail

die() { echo "::error::ensure-pull-secret: $*" >&2; exit 1; }

[ "$#" -ge 3 ] || die "usage: $0 <namespace> <secret-name> <host> [<host>...]"
ns="$1" name="$2"
shift 2
: "${REGISTRY_USERNAME:?REGISTRY_USERNAME is required}"
: "${REGISTRY_PASSWORD:?REGISTRY_PASSWORD is required}"

kubectl get namespace "${ns}" >/dev/null 2>&1 || kubectl create namespace "${ns}" >/dev/null

existing='{}'
if current="$(kubectl -n "${ns}" get secret "${name}" -o 'jsonpath={.data.\.dockerconfigjson}' 2>/dev/null)" \
  && [ -n "${current}" ]; then
  existing="$(printf '%s' "${current}" | base64 -d)"
fi

auth="$(printf '%s:%s' "${REGISTRY_USERNAME}" "${REGISTRY_PASSWORD}" | base64 -w0)"
merged="${existing}"
for host in "$@"; do
  merged="$(jq -c --arg host "${host}" --arg user "${REGISTRY_USERNAME}" --arg auth "${auth}" \
    '.auths = ((.auths // {}) + {($host): {username: $user, auth: $auth}})' <<<"${merged}")"
done
# The password is only inside `auth` (base64 user:password), as in any dockerconfigjson.

tmp="$(mktemp)"
trap 'rm -f "${tmp}"' EXIT
chmod 600 "${tmp}"
printf '%s' "${merged}" >"${tmp}"
kubectl -n "${ns}" create secret generic "${name}" --type=kubernetes.io/dockerconfigjson \
  --from-file=.dockerconfigjson="${tmp}" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
echo "pull secret ${ns}/${name}: hosts now $(jq -r '[.auths | keys[]] | join(", ")' <<<"${merged}")"
