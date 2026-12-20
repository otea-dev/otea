#!/bin/sh
# scripts/measure/assistant-turn.mjs on Linux, in Docker (node:24): a `git archive` of a ref is mounted
# read-only, copied into the container to get its runtime packages (npm ci --omit=dev; the seed of the
# large project and the script run from that copy), and each package folder given is measured there,
# from a copy in the container's own disk (a mount from Windows is slow to read, which is not what a
# Linux computer's file system costs).
# The packages are what `assistant-turn.mjs pack` built (the bundled dist, bin, presets, schemas).
#   sh scripts/measure/linux.sh <git ref> <folder of packages> <small|large> <runs> <package> [<package>...]
set -eu
ref="$1"; pkgs="$2"; size="$3"; runs="$4"; shift 4
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir "$work/src"
git archive "$ref" | tar -x -C "$work/src"
# Docker on Windows takes Windows paths for its mounts; MSYS_NO_PATHCONV keeps Git Bash from rewriting them.
if command -v cygpath >/dev/null 2>&1; then
  mount_src="$(cygpath -w "$work/src")"; mount_pkgs="$(cygpath -w "$pkgs")"
else
  mount_src="$work/src"; mount_pkgs="$pkgs"
fi
MSYS_NO_PATHCONV=1 docker run --rm \
  -v "$mount_src:/src:ro" -v "$mount_pkgs:/pkgs:ro" \
  -e SIZE="$size" -e RUNS="$runs" \
  node:24 sh -c '
    cp -r /src /work && cp -r /pkgs /pk && cd /work &&
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund >/dev/null 2>&1 &&
    for p in "$@"; do
      node scripts/measure/assistant-turn.mjs --pkg "/pk/$p" --size "$SIZE" --runs "$RUNS" --label "$p" --seed /work
    done' sh "$@"
