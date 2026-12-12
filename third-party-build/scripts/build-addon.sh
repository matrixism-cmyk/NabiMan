#!/usr/bin/env bash
# Builds one add-on archive: runs the recipe's build.sh into an empty
# directory, then packs what it left (scripts/addons-index.py pack).
#
#   scripts/build-addon.sh rhwp x86_64 addons-out
#   scripts/build-addon.sh fonts-noto-kr all addons-out
#     -> addons-out/<id>-<version>-linux-<arch>.tar.gz   (or -all.tar.gz for data)
#
# The archive is deterministic for the same files: plain ustar, sorted names,
# no owner, time 0 (or SOURCE_DATE_EPOCH), modes 0755 and 0644, one gzip
# member without a time. It holds <id>/package.json (the recipe's entry) and
# <id>/package-manifest.json (every file's sha256), which the installer
# compares with the signed index before it unpacks anything for use.
# An add-on whose recipe names license.source_file (GPL programs) also gets
#     -> addons-out/<id>-<version>-source.tar.gz
# with the upstream tarballs its build.sh downloaded (it copies them to
# $ADDON_SOURCE_DIR) and the recipe's build files (addons-index.py source).
# scripts/check-addon-compat.sh proves a program archive on old distributions.
set -euo pipefail

[ $# -eq 3 ] || { echo "Usage: $0 ID ARCH OUTDIR   (ARCH: x86_64, aarch64, or all for data)" >&2; exit 2; }
id=$1; arch=$2
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
[[ "$id" =~ ^[a-z][a-z0-9-]{0,31}$ ]] || { echo "not an add-on id: $id" >&2; exit 2; }
case "$arch" in x86_64|aarch64|all) ;; *) echo "ARCH is x86_64, aarch64 or all, not $arch" >&2; exit 2 ;; esac
recipe=$repo_root/packaging/addons/$id
[ -f "$recipe/recipe.json" ] && [ -f "$recipe/build.sh" ] || { echo "no recipe for $id (packaging/addons/$id/recipe.json, build.sh)" >&2; exit 1; }
mkdir -p "$3"; out=$(cd "$3" && pwd)

stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
mkdir "$stage/files" "$stage/source"
ADDON_SOURCE_DIR=$stage/source bash "$recipe/build.sh" "$arch" "$stage/files"
python3 "$repo_root/scripts/addons-index.py" pack --recipe "$recipe" --arch "$arch" --stage "$stage/files" --out "$out"
if [ "$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1],encoding="utf-8"))["entry"]["license"].get("source_file") or "")' "$recipe/recipe.json")" != "" ]; then
    python3 "$repo_root/scripts/addons-index.py" source --recipe "$recipe" --upstream "$stage/source/upstream" --out "$out"
fi

