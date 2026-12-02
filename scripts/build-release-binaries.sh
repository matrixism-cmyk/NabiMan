#!/usr/bin/env bash
# Builds the three shipped binaries (nabiman-server, nabiman-privileged-helper,
# nabiman-recovery) for release: inside an AlmaLinux 8 container, so they link
# against glibc 2.28 and start on RHEL/Rocky/Alma 8+, Ubuntu 20.04+, Debian 10+.
# (A binary built on the CI runner itself needs that runner's glibc: v1.0.0,
# built on Ubuntu 24.04, asked for GLIBC_2.38 and did not start on Ubuntu 22.04.)
#
#   scripts/build-release-binaries.sh        -> backend/target/glibc228/release/
#
# The container gets the host's rustup toolchain and cargo registry (the same
# compiler as every other build here; rustc itself runs on glibc 2.17+), the
# repository, and a C compiler from the image. Works the same on x86_64 and
# aarch64 hosts (the image is a multi-arch index pinned by digest; CI fails
# when the pin is missing, scripts/check-docker-pins.sh).
# scripts/check-release-compat.sh proves the result in old distributions.
#
# Environment: NABIMAN_GIT_COMMIT (default: this checkout's HEAD), recorded in
# the binary; RUSTUP_TOOLCHAIN (default: the active one); NABIMAN_BUILD_JOBS.
set -euo pipefail

BUILD_IMAGE='almalinux:8@sha256:768bedc30fe0a536adb0a65d2eddb7caad364e514fbddd0ae9e026975f590342'
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
out=backend/target/glibc228

command -v docker >/dev/null || { echo "docker is required (the build runs in $BUILD_IMAGE)" >&2; exit 1; }
cargo_home=${CARGO_HOME:-$HOME/.cargo}
rustup_home=${RUSTUP_HOME:-$HOME/.rustup}
[ -x "$cargo_home/bin/cargo" ] && [ -d "$rustup_home/toolchains" ] || { echo "a rustup toolchain is required ($cargo_home, $rustup_home)" >&2; exit 1; }
toolchain=${RUSTUP_TOOLCHAIN:-$(cd "$repo_root/backend" && rustup show active-toolchain | cut -d' ' -f1)}
commit=${NABIMAN_GIT_COMMIT:-$(git -C "$repo_root" rev-parse HEAD)}

docker run --rm \
    -v "$repo_root":/work -v "$cargo_home":/cargo -v "$rustup_home":/rustup \
    -e CARGO_HOME=/cargo -e RUSTUP_HOME=/rustup -e RUSTUP_TOOLCHAIN="$toolchain" \
    -e NABIMAN_GIT_COMMIT="$commit" -e CARGO_TARGET_DIR="/work/$out" \
    -e HOST_OWNER="$(id -u):$(id -g)" -e JOBS="${NABIMAN_BUILD_JOBS:-}" \
    -w /work/backend "$BUILD_IMAGE" bash -euc '
        # Whatever happens, hand the files back to the user who started this.
        trap "chown -R \"$HOST_OWNER\" \"$CARGO_TARGET_DIR\" /cargo/registry /cargo/git 2>/dev/null || true" EXIT
        dnf -y -q install gcc gcc-c++ make cmake >/dev/null
        ldd --version | head -n1
        /cargo/bin/cargo build --release --locked ${JOBS:+-j "$JOBS"}
    '
for name in nabiman-server nabiman-privileged-helper nabiman-recovery; do
    [ -x "$repo_root/$out/release/$name" ] || { echo "missing $out/release/$name" >&2; exit 1; }
done
echo "Built $out/release/{nabiman-server,nabiman-privileged-helper,nabiman-recovery} ($toolchain, commit $commit)"
