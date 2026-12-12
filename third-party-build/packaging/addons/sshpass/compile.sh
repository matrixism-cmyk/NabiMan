# shellcheck shell=bash disable=SC2154
# sshpass, static: one C file. Sourced by ../musl/inner.sh (CC, JOBS, out, unpack).
src=$(unpack sshpass-1.10.tar.gz)
(cd "$src" && ./configure LDFLAGS=-static >/dev/null && make -j"$JOBS" >/dev/null)
install -m 755 "$src/sshpass" "$out/bin/sshpass"
strip "$out/bin/sshpass"
install -m 644 "$src/COPYING" "$out/licenses/sshpass-COPYING"
