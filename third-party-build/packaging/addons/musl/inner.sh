#!/usr/bin/env bash
# The part of a static add-on build that compiles (static-build.sh runs it,
# in the build image): musl from its pinned tarball with the patches of
# toolchain.json, then the recipe's compile.sh with that musl as the only
# C library.
#
#   WORK=... RECIPES=.../packaging/addons MUSL_TARBALL=musl-X.tar.gz JOBS=4 inner.sh ID
#
# WORK/upstream holds the tarballs (already checked). compile.sh is sourced
# with: CC (musl-gcc), JOBS, $dep (a prefix for libraries it builds), $out
# (bin/<tool> and licenses/<name> go there) and unpack NAME (extracts a
# tarball into the build directory and prints the directory it made).
set -euo pipefail

id=$1
work=${WORK:?}; recipes=${RECIPES:?}; JOBS=${JOBS:-2}
# shellcheck disable=SC2034  # dep and out are for compile.sh
build=$work/build; out=$work/out; dep=$build/dep; tc=$build/toolchain
mkdir -p "$build" "$out/bin" "$out/licenses" "$dep"

unpack() { # tarball name -> the one directory it holds
    local name=$1 top
    top=$(tar -tzf "$work/upstream/$name" | head -n1 | cut -d/ -f1)
    [[ "$top" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || { echo "$name: unexpected top directory" >&2; exit 1; }
    rm -rf "${build:?}/$top"
    tar -C "$build" --no-same-owner -xzf "$work/upstream/$name"
    printf '%s\n' "$build/$top"
}

src=$(unpack "${MUSL_TARBALL:?}")
for patch in "$recipes"/musl/patches/*.patch; do
    echo "musl: $(basename "$patch")"
    patch -d "$src" -p1 -s --no-backup-if-mismatch < "$patch"
done
(cd "$src" && ./configure --prefix="$tc" --disable-shared --enable-wrapper=gcc >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null)
install -m 644 "$src/COPYRIGHT" "$out/licenses/musl-COPYRIGHT"
# The kernel's own headers (linux/, asm/): declarations only, no code.
for name in linux asm asm-generic; do
    for from in "/usr/include/$name" "/usr/include/$(gcc -dumpmachine)/$name"; do
        if [ -d "$from" ] && [ ! -e "$tc/include/$name" ]; then ln -s "$from" "$tc/include/$name"; fi
    done
done
export CC="$tc/bin/musl-gcc"
"$CC" --version | head -n1
echo "musl $(cat "$src/VERSION") with $(ls "$recipes"/musl/patches | wc -l) patches"

# shellcheck source=/dev/null
. "$recipes/$id/compile.sh"
