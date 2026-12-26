#!/bin/sh
if [ $# -lt 2 ]; then
  echo "usage: probe-box.sh <writable folder> <command> [args...]" >&2
  exit 2
fi
command -v bwrap >/dev/null 2>&1 || { echo "probe-box: bwrap is not installed, so nothing ran" >&2; exit 2; }
home=$(cd "${HOME:?is not set, so nothing ran}" && pwd -P) || exit 2
repo=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd -P) || exit 2
dir=$(cd "$1" && pwd -P) || exit 2
node=$(command -v node) && node=$(cd "${node%/*}" && pwd -P)/node
case "$node" in "$home"/*) path=${node%/*}:$PATH ;; *) path=$PATH node= ;; esac
shift
case "$home/" in "${dir%/}"/* | "${repo%/}"/*) dir= ;; esac
case "$repo/" in "${dir%/}"/*) dir= ;; esac
if [ -z "$dir" ] || [ ! -f "$repo/kit.manifest.json" ]; then
  echo "probe-box: give a folder that holds nothing but this probe, and start the script where it lies in the kit" >&2
  exit 2
fi
exec bwrap --ro-bind / / --dev /dev --proc /proc --tmpfs /run --tmpfs /tmp --dir /tmp/home --tmpfs "$home" \
  --ro-bind "$repo" "$repo" ${node:+--ro-bind "$(readlink -f "$node")" "$node"} --bind "$dir" "$dir" \
  --unshare-net --unshare-pid --unshare-ipc --die-with-parent --new-session --clearenv \
  --setenv PATH "$path" --setenv HOME /tmp/home --setenv TMPDIR /tmp --setenv LANG C.UTF-8 --chdir "$dir" -- "$@"
