#!/usr/bin/env bash
# Fills STAGE with the fonts-noto-kr add-on: the four OTFs and the licence
# text named in recipe.json, each downloaded from the pinned upstream commit
# and kept only if its size and sha256 are the ones recorded there.
#
#   packaging/addons/fonts-noto-kr/build.sh all STAGE      (scripts/build-addon.sh runs this)
#
# Nothing is renamed or changed (SIL OFL 1.1). ADDON_FETCH_FROM, when set, is
# a directory holding the files under their `from` paths: used instead of the
# network (the sha256 check is the same).
set -euo pipefail

[ $# -eq 2 ] || { echo "Usage: $0 all STAGE" >&2; exit 2; }
arch=$1; stage=$(realpath "$2")
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[ "$arch" = all ] || { echo "fonts-noto-kr is for every architecture: build it as 'all', not $arch" >&2; exit 2; }
[ -d "$stage" ] && [ -z "$(ls -A "$stage")" ] || { echo "$stage must be an empty directory" >&2; exit 2; }

# to, URL, from, size, sha256: one line each, tab-separated.
plan=$(python3 - "$here/recipe.json" <<'PY'
import json, re, sys
source = json.load(open(sys.argv[1], encoding='utf-8'))['source']
repository = source['repository']
assert re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repository), repository
for f in source['files']:
    assert re.fullmatch(r'[0-9a-f]{40}', f['commit']) and re.fullmatch(r'[0-9a-f]{64}', f['sha256']), f
    for path in (f['to'], f['from']):
        assert re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._/-]*', path) and '..' not in path, path
    print(f['to'], f'https://raw.githubusercontent.com/{repository}/{f["commit"]}/{f["from"]}', f['from'], f['size'], f['sha256'], sep='\t')
PY
)
while IFS=$'\t' read -r to url from size sha256; do
    mkdir -p "$(dirname "$stage/$to")"
    if [ -n "${ADDON_FETCH_FROM:-}" ]; then
        cp -- "$ADDON_FETCH_FROM/$from" "$stage/$to"
    else
        curl -fsSL --retry 3 --proto '=https' --tlsv1.2 --max-filesize 67108864 -o "$stage/$to" "$url"
    fi
    actual_size=$(stat -c %s "$stage/$to")
    actual=$(sha256sum "$stage/$to" | cut -d' ' -f1)
    if [ "$actual_size" != "$size" ] || [ "$actual" != "$sha256" ]; then
        echo "$to: not the pinned file ($actual_size bytes, sha256 $actual; recipe.json says $size, $sha256)" >&2
        exit 1
    fi
    chmod 644 "$stage/$to"
    echo "$to: $size bytes, sha256 ok"
done <<< "$plan"
