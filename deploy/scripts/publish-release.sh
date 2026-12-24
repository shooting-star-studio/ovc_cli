#!/usr/bin/env bash
# Copy one release to the public bucket ovc-releases on the shared MinIO.
# The release workflow (silo job) runs it on the VPS with --local. By hand from another machine it goes
# over SSH, with VPS_* in the repo-root .env.
#
#   deploy/scripts/publish-release.sh v0.2.0 dist/                 # a release: also moves `latest`
#   deploy/scripts/publish-release.sh v0.3.0-beta.1 dist/ --prerelease
#   deploy/scripts/publish-release.sh v0.2.0 dist/ --local         # already on the VPS: no SSH
#
# <dir> holds the archives, SHA256SUMS, install.sh and install.ps1. Layout in the bucket, served by the
# chart's `releases` Ingress as https://<web host>/...:
#   releases/<tag>/<files>   every file of the release (immutable, cached for a year)
#   releases/beta            text file naming the newest release, prereleases included
#   releases/latest          text file naming the newest non-prerelease
#   install.sh, install.ps1  the installers of the latest release (served as /install.sh, /install.ps1)
# The release's own files go up first and the pointers last, so an installer never finds a tag
# whose files aren't there yet.
#
# Needs bucket ovc-releases and Secret ovc-releases in ovc-server-prod: deploy/scripts/setup-releases-in-pod.sh
set -euo pipefail

TAG="${1:-}"; DIR="${2:-}"; PRERELEASE=0; LOCAL=0
for arg in "${@:3}"; do
  case "$arg" in
    --prerelease) PRERELEASE=1 ;;
    --local) LOCAL=1 ;;
    *) echo "unknown option $arg" >&2; exit 1 ;;
  esac
done
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || { echo "usage: publish-release.sh vX.Y.Z <dir> [--prerelease] [--local]" >&2; exit 1; }
[[ -d "$DIR" ]] || { echo "no directory $DIR" >&2; exit 1; }
for f in SHA256SUMS install.sh install.ps1; do
  [[ -f "$DIR/$f" ]] || { echo "$DIR/$f is missing" >&2; exit 1; }
done

# on_vps <command>: run it on the VPS, with this function's stdin
if [[ $LOCAL == 1 ]]; then
  on_vps() { bash -c "$1"; }
else
  source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/../../.claude/skills/vps/scripts/_lib.sh"
  on_vps() { vps_ssh "$TARGET" "$1"; }
fi

UPLOAD=/root/ovc-release-upload
echo "==> Copying $DIR to $UPLOAD on the VPS"
COPYFILE_DISABLE=1 tar -cf - -C "$DIR" . | on_vps "rm -rf '$UPLOAD' && mkdir -p '$UPLOAD' && tar xf - -C '$UPLOAD'"

echo "==> Copying $TAG to ovc-releases"
on_vps "TAG=$(printf %q "$TAG") PRERELEASE=$PRERELEASE UPLOAD=$(printf %q "$UPLOAD") bash -s" <<'REMOTE_SCRIPT'
set -euo pipefail
trap 'rm -rf "$UPLOAD"' EXIT
key() { kubectl -n ovc-server-prod get secret ovc-releases -o jsonpath="{.data.$1}" | base64 -d; }
# The host can't resolve cluster DNS, but it reaches the MinIO Service's cluster IP.
ip="$(kubectl -n registry get svc minio -o jsonpath='{.spec.clusterIP}')"
# Credentials go to the container through the environment, not the command line.
export MC_HOST_r="http://$(key S3_ACCESS_KEY_ID):$(key S3_SECRET_ACCESS_KEY)@$ip:9000"
docker run --rm --network host -e MC_HOST_r -e TAG -e PRERELEASE \
  -v "$UPLOAD:/release:ro" --entrypoint /bin/sh pgsty/mc:latest -ec '
    export MC_CONFIG_DIR=/tmp/mc
    B=r/ovc-releases
    FOREVER="Cache-Control=public, max-age=31536000, immutable"
    FRESH="Cache-Control=no-cache"
    cd /release
    for f in *; do
      case "$f" in
        *.sh | *.ps1 | SHA256SUMS) mc cp --quiet --attr "$FOREVER;Content-Type=text/plain" "$f" "$B/releases/$TAG/$f" ;;
        *) mc cp --quiet --attr "$FOREVER" "$f" "$B/releases/$TAG/$f" ;;
      esac
    done
    echo "$TAG" | mc pipe --quiet --attr "$FRESH;Content-Type=text/plain" "$B/releases/beta"
    if [ "$PRERELEASE" = 0 ]; then
      echo "$TAG" | mc pipe --quiet --attr "$FRESH;Content-Type=text/plain" "$B/releases/latest"
      mc cp --quiet --attr "$FRESH;Content-Type=text/plain" install.sh "$B/install.sh"
      mc cp --quiet --attr "$FRESH;Content-Type=text/plain" install.ps1 "$B/install.ps1"
    fi
    mc ls "$B/releases/$TAG/"'
REMOTE_SCRIPT
echo "Published $TAG$([[ $PRERELEASE == 1 ]] && echo ' (prerelease: latest and the root installers unchanged)')"
