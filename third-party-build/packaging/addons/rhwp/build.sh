#!/usr/bin/env bash
# Fills STAGE with the rhwp add-on: bin/rhwp built from the upstream commit
# pinned in recipe.json, and upstream's LICENSE and THIRD_PARTY_LICENSES.md.
#
#   packaging/addons/rhwp/build.sh x86_64|aarch64 STAGE    (scripts/build-addon.sh runs this)
#
# The build is `cargo build --release --locked --bin rhwp` inside the same
# AlmaLinux 8 image as the NabiMan binaries (the image named in
# scripts/build-release-binaries.sh, pinned by digest), so the program needs
# glibc 2.28 and nothing newer: upstream's own release binary needs 2.39.
# Native only: the runner's architecture is the one that is built.
#
# The source is fetched by commit; the tag must still name that commit (a
# moved tag stops the build). Only the directories the workspace needs are
# checked out. The Rust toolchain is the one upstream pins
# (rust-toolchain.toml), given as RUSTUP_TOOLCHAIN so that file's extra wasm
# target is not installed. Needs docker, git and rustup on the host.
#
# Environment: ADDON_WORK (scratch directory; default: a temporary one),
# ADDON_BUILD_JOBS.
set -euo pipefail

[ $# -eq 2 ] || { echo "Usage: $0 x86_64|aarch64 STAGE" >&2; exit 2; }
arch=$1; stage=$(realpath "$2")
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo_root=$(cd "$here/../../.." && pwd)
[ "$arch" = "$(uname -m)" ] || { echo "rhwp is built natively: this machine is $(uname -m), not $arch" >&2; exit 2; }
[ -d "$stage" ] && [ -z "$(ls -A "$stage")" ] || { echo "$stage must be an empty directory" >&2; exit 2; }

field() { python3 -c 'import json,sys; v=json.load(open(sys.argv[1],encoding="utf-8"))["source"][sys.argv[2]]; print(" ".join(v) if isinstance(v,list) else v)' "$here/recipe.json" "$1"; }
repository=$(field repository); tag=$(field tag); commit=$(field commit); toolchain=$(field rust_toolchain)
reports=$(field reports_version)
read -r -a checkout <<< "$(field checkout)"
[[ "$repository" =~ ^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "recipe.json: bad repository" >&2; exit 1; }
[[ "$tag" =~ ^v[0-9][0-9A-Za-z.]*$ ]] && [[ "$commit" =~ ^[0-9a-f]{40}$ ]] && [[ "$toolchain" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "recipe.json: bad tag, commit or toolchain" >&2; exit 1; }

# The image the NabiMan binaries are built in: one pin, in one place.
image=$(sed -n "s/^BUILD_IMAGE='\(.*\)'\$/\1/p" "$repo_root/scripts/build-release-binaries.sh")
[[ "$image" =~ ^[a-z0-9./_-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || { echo "scripts/build-release-binaries.sh names no image pinned by digest" >&2; exit 1; }

for tool in docker git; do command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }; done
cargo_home=${CARGO_HOME:-$HOME/.cargo}
rustup_home=${RUSTUP_HOME:-$HOME/.rustup}
[ -x "$cargo_home/bin/cargo" ] && [ -d "$rustup_home/toolchains" ] || { echo "a rustup toolchain is required ($cargo_home, $rustup_home)" >&2; exit 1; }
"$cargo_home/bin/rustup" toolchain list | grep -q "^$toolchain-" || "$cargo_home/bin/rustup" toolchain install "$toolchain" --profile minimal

if [ -n "${ADDON_WORK:-}" ]; then work=$(realpath "$ADDON_WORK"); mkdir -p "$work"; else work=$(mktemp -d); trap 'rm -rf "$work"' EXIT; fi
src=$work/rhwp-src
rm -rf "$src"; mkdir -p "$src"

# A tag that moved since it was pinned is not the source that was reviewed.
tagged=$(git ls-remote "$repository" "refs/tags/$tag" "refs/tags/$tag^{}" | tail -n1 | cut -f1)
[ "$tagged" = "$commit" ] || { echo "$repository: tag $tag is ${tagged:-missing}, recipe.json pins $commit" >&2; exit 1; }
git -C "$src" init -q
git -C "$src" remote add origin "$repository"
git -C "$src" sparse-checkout set --cone "${checkout[@]}"
git -C "$src" -c protocol.version=2 fetch -q --depth 1 --filter=blob:none origin "$commit"
git -C "$src" -c advice.detachedHead=false checkout -q --detach FETCH_HEAD
[ "$(git -C "$src" rev-parse HEAD)" = "$commit" ] || { echo "the checkout is not $commit" >&2; exit 1; }
python3 - "$here/recipe.json" "$src" <<'PY'
import hashlib, json, pathlib, sys
for name, sha256 in json.load(open(sys.argv[1], encoding='utf-8'))['source']['files'].items():
    actual = hashlib.sha256((pathlib.Path(sys.argv[2]) / name).read_bytes()).hexdigest()
    if actual != sha256:
        sys.exit(f'{name} at the pinned commit has sha256 {actual}, recipe.json says {sha256}: read the licence again before changing the pin')
PY

docker run --rm \
    -v "$src":/src -v "$cargo_home":/cargo -v "$rustup_home":/rustup \
    -e CARGO_HOME=/cargo -e RUSTUP_HOME=/rustup -e RUSTUP_TOOLCHAIN="$toolchain" \
    -e CARGO_TARGET_DIR=/src/target -e HOST_OWNER="$(id -u):$(id -g)" -e JOBS="${ADDON_BUILD_JOBS:-}" \
    -w /src "$image" bash -euc '
        # Whatever happens, hand the files back to the user who started this.
        trap "chown -R \"$HOST_OWNER\" /src /cargo/registry /cargo/git 2>/dev/null || true" EXIT
        dnf -y -q install gcc gcc-c++ make cmake >/dev/null
        ldd --version | head -n1
        /cargo/bin/cargo build --release --locked --bin rhwp ${JOBS:+-j "$JOBS"}
    '
built=$src/target/release/rhwp
[ -x "$built" ] || { echo "the build left no target/release/rhwp" >&2; exit 1; }
# The installer asks exactly this, with an empty environment, before it puts the program in use.
said=$(env -i "$built" --version)
[ "$said" = "$reports" ] || { echo "rhwp --version says '$said', not '$reports'" >&2; exit 1; }

install -D -m 755 "$built" "$stage/bin/rhwp"
install -m 644 "$src/LICENSE" "$src/THIRD_PARTY_LICENSES.md" "$stage/"
echo "Built rhwp $tag ($commit) for $arch in ${image%%@*} with Rust $toolchain"
