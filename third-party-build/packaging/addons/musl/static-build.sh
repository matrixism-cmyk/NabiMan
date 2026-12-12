#!/usr/bin/env bash
# Builds one fully static add-on program (tmux, socat, sshpass) and fills
# STAGE with it. The recipes' build.sh files run this:
#
#   packaging/addons/musl/static-build.sh RECIPE_DIR x86_64|aarch64 STAGE
#
# Everything that ends up in the program is a tarball pinned by size and
# sha256: the upstream sources named in the recipe's `source.tarballs`, and
# musl (toolchain.json here, with its patches). They are downloaded here, on
# the host; the build itself (inner.sh, then the recipe's compile.sh) runs in
# the AlmaLinux 8 image of scripts/build-release-binaries.sh, pinned by
# digest, whose gcc only compiles: no library of the image is linked in.
# Native only: the runner's architecture is the one that is built.
#
# The result must be static (no program interpreter, no NEEDED library) and
# answer its probe with an empty environment exactly as the recipe says
# (`source.reports_version`), or nothing is staged.
#
# Environment:
#   ADDON_WORK        scratch directory (default: a temporary one)
#   ADDON_FETCH_FROM  a directory holding the tarballs by name: used instead of
#                     the network (the size and sha256 checks are the same)
#   ADDON_SOURCE_DIR  where the tarballs are copied for the source asset
#                     (scripts/build-addon.sh sets it; GPL programs need it)
#   ADDON_BUILD_JOBS  make -j
#   ADDON_BUILD_NATIVE=1  no container: this host's gcc, make, patch and yacc.
#                     For trying a recipe; what is published is built in the image.
set -euo pipefail

[ $# -eq 3 ] || { echo "Usage: $0 RECIPE_DIR x86_64|aarch64 STAGE" >&2; exit 2; }
recipe=$(cd "$1" && pwd); arch=$2; stage=$(realpath "$3")
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd "$here/../../.." && pwd)
id=$(basename "$recipe")
[ "$arch" = "$(uname -m)" ] || { echo "$id is built natively: this machine is $(uname -m), not $arch" >&2; exit 2; }
[ -d "$stage" ] && [ -z "$(ls -A "$stage")" ] || { echo "$stage must be an empty directory" >&2; exit 2; }
[ -f "$recipe/recipe.json" ] && [ -f "$recipe/compile.sh" ] || { echo "$recipe needs recipe.json and compile.sh" >&2; exit 2; }

if [ -n "${ADDON_WORK:-}" ]; then work=$(realpath -m "$ADDON_WORK"); else work=$(mktemp -d); trap 'rm -rf "$work"' EXIT; fi
rm -rf "$work/upstream" "$work/build" "$work/out"; mkdir -p "$work/upstream" "$work/build" "$work/out"

# name, URL, size, sha256 of every tarball (musl first); then tool, path, the
# probe's answer and the licence files (to <TAB> from), as the recipe says.
python3 - "$recipe/recipe.json" "$here/toolchain.json" "$here/patches" > "$work/plan" <<'PY'
import hashlib, json, pathlib, re, sys
recipe, toolchain = (json.load(open(p, encoding='utf-8')) for p in sys.argv[1:3])
patches = pathlib.Path(sys.argv[3])
source, musl = recipe['source'], toolchain['musl']
tarballs = [musl] + source['tarballs']
assert len({t['name'] for t in tarballs}) == len(tarballs), 'a tarball is named twice'
for t in tarballs:
    assert re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.tar\.gz', t['name']), t
    assert re.fullmatch(r'https?://[A-Za-z0-9.-]+/[!-~]{1,300}', t['url']) and "'" not in t['url'], t
    assert t['url'].startswith('https://') or t.get('plain_http') is True, f'{t["name"]}: http needs "plain_http": true (and a reason in the recipe)'
    assert isinstance(t['size'], int) and 0 < t['size'] < 64 << 20 and re.fullmatch(r'[0-9a-f]{64}', t['sha256']), t
    print('tarball', t['name'], t['url'], t['size'], t['sha256'], sep='\t')
print('musl', musl['name'], sep='\t')
names = [p['file'] for p in toolchain['patches']]
assert names == sorted(names) and sorted(names) == sorted(f.name for f in patches.iterdir()), 'toolchain.json and musl/patches do not name the same files'
for p in toolchain['patches']:
    assert re.fullmatch(r'[0-9a-f]{40}', p['commit']), p
    actual = hashlib.sha256((patches / p['file']).read_bytes()).hexdigest()
    assert actual == p['sha256'], f'{p["file"]} has sha256 {actual}, toolchain.json says {p["sha256"]}'
    print('patch', p['file'], sep='\t')
assert re.fullmatch(r'[ -~]{1,80}', source['reports_version']), source
print('reports', source['reports_version'], sep='\t')
for to, origin in sorted(source['license_files'].items()):
    for path in (to, origin):
        assert re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._/-]*', path) and '..' not in path, path
    print('license', to, origin, sep='\t')
tools = recipe['entry']['tools']
assert len(tools) == 1 and re.fullmatch(r'bin/[a-z][a-z0-9_-]*', tools[0]['path']), tools
print('tool', tools[0]['name'], tools[0]['path'], sep='\t')
print('sourcefile', recipe['entry']['license'].get('source_file') or '-', sep='\t')
PY
rows() { sed -n "s/^$1\t//p" "$work/plan"; }

while IFS=$'\t' read -r name url size sha256; do
    if [ -n "${ADDON_FETCH_FROM:-}" ]; then
        cp -- "$ADDON_FETCH_FROM/$name" "$work/upstream/$name"
    else
        # The sha256 below is what is trusted; one upstream (socat) has no usable https.
        curl -fsSL --retry 3 --proto '=https,http' --proto-redir '=https' --tlsv1.2 --max-filesize 67108864 -o "$work/upstream/$name" "$url"
    fi
    actual_size=$(stat -c %s "$work/upstream/$name")
    actual=$(sha256sum "$work/upstream/$name" | cut -d' ' -f1)
    if [ "$actual_size" != "$size" ] || [ "$actual" != "$sha256" ]; then
        echo "$name: not the pinned file ($actual_size bytes, sha256 $actual; pinned: $size, $sha256)" >&2
        exit 1
    fi
    echo "$name: $size bytes, sha256 ok"
done < <(rows tarball)

jobs=${ADDON_BUILD_JOBS:-$(nproc)}
if [ "${ADDON_BUILD_NATIVE:-}" = 1 ]; then
    echo "ADDON_BUILD_NATIVE=1: building with this host's compiler, not in the release image" >&2
    WORK=$work RECIPES=$repo_root/packaging/addons JOBS=$jobs MUSL_TARBALL=$(rows musl) bash "$here/inner.sh" "$id"
else
    # The image the NabiMan binaries are built in: one pin, in one place.
    image=$(sed -n "s/^BUILD_IMAGE='\(.*\)'\$/\1/p" "$repo_root/scripts/build-release-binaries.sh")
    [[ "$image" =~ ^[a-z0-9./_-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || { echo "scripts/build-release-binaries.sh names no image pinned by digest" >&2; exit 1; }
    command -v docker >/dev/null || { echo "docker is required (or ADDON_BUILD_NATIVE=1 to try a recipe on this host)" >&2; exit 1; }
    docker run --rm \
        -v "$work":/work -v "$repo_root/packaging/addons":/recipes:ro \
        -e WORK=/work -e RECIPES=/recipes -e JOBS="$jobs" -e MUSL_TARBALL="$(rows musl)" -e HOST_OWNER="$(id -u):$(id -g)" \
        -w /work "$image" bash -euc '
            # Whatever happens, hand the files back to the user who started this.
            trap "chown -R \"$HOST_OWNER\" /work 2>/dev/null || true" EXIT
            dnf -y -q install gcc make patch byacc diffutils findutils file pkgconf-pkg-config kernel-headers >/dev/null
            bash /recipes/musl/inner.sh "$0"
        ' "$id"
fi

IFS=$'\t' read -r tool path < <(rows tool)
built=$work/out/$path
[ -x "$built" ] || { echo "the build left no $path" >&2; exit 1; }
# Static: nothing of the host is loaded. (scripts/check-addon-compat.sh asks again, of the archive.)
if readelf -lW "$built" | grep -q 'INTERP'; then echo "$path asks for a program interpreter: not static" >&2; exit 1; fi
if readelf -dW "$built" 2>/dev/null | grep -q '(NEEDED)'; then echo "$path needs a shared library: not static" >&2; exit 1; fi
reports=$(rows reports)
probe=-V   # tmux, socat and sshpass all answer -V (scripts/addons-index.py PROBES, addon_layout.rs::probe)
# The installer asks exactly this, with an empty environment, before it puts the program in use.
said=$(env -i PATH=/usr/bin:/bin LC_ALL=C "$built" "$probe" 2>&1 | head -n 2 | grep -F -m1 -- "$reports" || true)
[ -n "$said" ] || { echo "$tool $probe does not say '$reports':" >&2; env -i "$built" "$probe" 2>&1 | head -n 3 >&2 || true; exit 1; }

install -D -m 755 "$built" "$stage/$path"
while IFS=$'\t' read -r to from; do
    [ -s "$work/out/licenses/$from" ] || { echo "the build left no licence file $from" >&2; exit 1; }
    install -D -m 644 "$work/out/licenses/$from" "$stage/$to"
done < <(rows license)
source_file=$(rows sourcefile)
if [ "$source_file" != - ]; then
    # GPL: the archive says where its exact source is (the asset scripts/build-addon.sh makes).
    cat > "$stage/SOURCE.txt" <<TEXT
$id is free software under the GNU General Public License: see LICENSE.
It is linked with the musl C library (LICENSE.musl).

The complete corresponding source of this build (the upstream source
tarballs exactly as published, musl with the patches applied to it, and the
scripts that built this program) is the file

    $source_file

published in the same place as this add-on:

    https://github.com/matrixism-cmyk/NabiMan/releases/download/addons/$source_file

A mirror that serves this add-on (update_base_url) serves that file beside it.
TEXT
    chmod 644 "$stage/SOURCE.txt"
fi
if [ -n "${ADDON_SOURCE_DIR:-}" ]; then

    mkdir -p "$ADDON_SOURCE_DIR/upstream"
    cp -- "$work"/upstream/*.tar.gz "$ADDON_SOURCE_DIR/upstream/"
fi
echo "Built $id for $arch: static, $(stat -c %s "$built") bytes, says '$said'"
