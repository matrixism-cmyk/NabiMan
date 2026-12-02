#!/usr/bin/env bash
# Proves that a packaged release starts on the oldest distributions it claims:
# the three binaries may need at most glibc 2.28, and the packaged server is
# started inside Rocky Linux 8 (glibc 2.28) and Ubuntu 22.04 (glibc 2.35)
# containers until it answers GET /healthz and serves the web interface.
#
#   scripts/check-release-compat.sh release/nabiman-linux-x86_64.tar.gz
#   scripts/check-release-compat.sh ARCHIVE --native   # no containers: this host only
#
# Fails when a binary needs a newer glibc or cannot start. The images are
# multi-arch indexes pinned by digest (scripts/check-docker-pins.sh).
set -euo pipefail

COMPAT_IMAGES=(
    'rockylinux:8@sha256:bb506c7fb739275cb4af329f8ff21c558af43b4398bf1bb3d93ae417dac92732'
    'ubuntu:22.04@sha256:b000e69a50ff940390233025e7a337fb8469b509e2334fa4d018ac30f3e18cdb'
)
MAX_GLIBC=2.28
BINARIES=(nabiman-server nabiman-privileged-helper nabiman-recovery)

[ $# -ge 1 ] || { echo "Usage: $0 ARCHIVE.tar.gz [--native]" >&2; exit 2; }
archive=$(realpath "$1"); native=${2:-}
stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
tar -C "$stage" -xzf "$archive"
chmod -R a+rX "$stage"

status=0
for name in "${BINARIES[@]}"; do
    needs=$(objdump -T "$stage/nabiman/$name" | grep -o 'GLIBC_[0-9.]*' | sort -Vu | tail -n1)
    echo "$name: highest glibc symbol version ${needs:-none (static)}"
    highest=$(printf '%s\n%s\n' "${needs#GLIBC_}" "$MAX_GLIBC" | sort -V | tail -n1)
    if [ -n "$needs" ] && [ "$highest" != "$MAX_GLIBC" ]; then
        echo "$name needs $needs: newer than glibc $MAX_GLIBC" >&2; status=1
    fi
done
[ "$status" -eq 0 ] || exit 1

# Runs inside each distribution with nothing installed: bash and glibc only.
cat > "$stage/start.sh" <<'INNER'
set -eu
pkg=$1; port=18793; work=$(mktemp -d)
(. /etc/os-release 2>/dev/null && echo "== $PRETTY_NAME, $(ldd --version 2>&1 | head -n1)")
for name in nabiman-server nabiman-privileged-helper nabiman-recovery; do
    if ldd "$pkg/$name" 2>&1 | grep -E 'not found|GLIBC_'; then echo "$name cannot be loaded here" >&2; exit 1; fi
done
"$pkg/nabiman-server" --version
"$pkg/nabiman-privileged-helper" --version
"$pkg/nabiman-recovery" --help >/dev/null
mkdir "$work/data"
# From its own empty folder: a server started where a ./data/mec.db lies would move that file.
cd "$work"
env -i PATH="$PATH" HOME="$work" NABIMAN_CONFIG=none NABIMAN_DATA_DIR="$work/data" NABIMAN_MEC_MODE=mock \
    NABIMAN_STATIC="$pkg/static" NABIMAN_PORT=$port NABIMAN_PASSWORD=local-release-test-password \
    NABIMAN_CLAUDE_SOCKET="$work/claude.sock" TMUX_TMPDIR="$work" \
    "$pkg/nabiman-server" > "$work/server.log" 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; rm -rf "$work"' EXIT
ask() { # path -> the status line and body
    exec 3<>"/dev/tcp/127.0.0.1/$port" || return 1
    printf 'GET %s HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n' "$1" >&3
    cat <&3; exec 3<&- 3>&-
}
for _ in $(seq 1 120); do
    kill -0 "$pid" 2>/dev/null || { echo "the server exited:" >&2; tail -n 30 "$work/server.log" >&2; exit 1; }
    if answer=$(ask /healthz 2>/dev/null) && printf '%s' "$answer" | head -n1 | grep -q ' 200'; then
        ask / | grep -qi '<html' || { echo "the web interface did not load" >&2; exit 1; }
        echo "started and answered: GET /healthz 200, GET / is the web interface"
        exit 0
    fi
    sleep 0.5
done
echo "the server did not answer within 60 s:" >&2; tail -n 30 "$work/server.log" >&2; exit 1
INNER

if [ "$native" = --native ]; then
    bash "$stage/start.sh" "$stage/nabiman"
    exit 0
fi
command -v docker >/dev/null || { echo "docker is required (or pass --native)" >&2; exit 1; }
for image in "${COMPAT_IMAGES[@]}"; do
    echo "--- ${image%%@*}"
    docker run --rm -v "$stage":/pkg:ro "$image" bash /pkg/start.sh /pkg/nabiman
done
echo "Release compatibility passed: glibc <= $MAX_GLIBC, starts in ${COMPAT_IMAGES[*]%%@*}"
