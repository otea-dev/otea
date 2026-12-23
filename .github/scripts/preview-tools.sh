#!/usr/bin/env bash
# The tools whose previews the tests make (ffmpeg, poppler), on the Ubuntu runner. The mirror the
# runner downloads from answered in seconds for weeks and then took a quarter of an hour, so their
# packages are kept in the Actions cache (ci.yml) and fetched while the tests run when they are not.
#
#   fetch    downloads the packages into the folder, changing nothing else on the system
#   install  installs from the folder, after each package matches the hash of the signed index
#   list     prints the hash of each package in the folder (ci.yml saves it again when that changes)
#
# Every apt-get has its limit inside sudo: a `timeout` outside runs as the runner's user, which may
# not signal what root runs, and an apt-get left behind keeps the lock of the next one.
set -euo pipefail

dir="$HOME/preview-debs"
packages=(ffmpeg poppler-utils)

# apt checks the signature of what it reads here. The Microsoft source is dropped first: its key
# breaks `apt-get update` on some runners.
index() {
  sudo rm -f /etc/apt/sources.list.d/microsoft-prod.list /etc/apt/sources.list.d/microsoft-prod.sources
  sudo timeout -k 10 150 apt-get update -qq -o Acquire::Retries=2 -o Acquire::http::Timeout=30
}

# apt_install <seconds> [apt-get options]
apt_install() {
  local limit="$1"
  shift
  sudo timeout -k 10 "$limit" apt-get install -y --no-install-recommends -o Dir::Cache::Archives="$dir" "$@" "${packages[@]}"
}

case "${1:-}" in
  fetch)
    index
    mkdir -p "$dir/partial"
    apt_install 1300 --download-only
    sudo chown -R "$(id -u):$(id -g)" "$dir"
    sudo rm -rf "$dir/partial" "$dir/lock"
    ;;
  install)
    index
    # apt takes a file already in its folder by its size alone, so the hashes are compared here.
    for file in "$dir"/*.deb; do
      name="$(dpkg-deb -f "$file" Package)"
      version="$(dpkg-deb -f "$file" Version)"
      sum="$(sha256sum "$file" | cut -d' ' -f1)"
      if ! apt-cache show "$name=$version" | grep -x "SHA256: $sum" > /dev/null; then
        echo "::warning::$name $version in the cache is not what the signed index lists"
        exit 1
      fi
    done
    mkdir -p "$dir/partial"
    apt_install 150 -qq --no-download
    sudo rm -rf "$dir/partial" "$dir/lock"
    command -v ffmpeg pdftoppm
    ;;
  list)
    find "$dir" -name '*.deb' -exec sha256sum {} + 2>/dev/null | sort || true
    ;;
  *)
    echo "usage: preview-tools.sh fetch|install|list" >&2
    exit 2
    ;;
esac
