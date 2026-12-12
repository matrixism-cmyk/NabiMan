# shellcheck shell=bash disable=SC2154
# socat, static, without OpenSSL, readline and libwrap: the serial bridge uses
# ptys, TCP and exec only. Sourced by ../musl/inner.sh (CC, JOBS, out, unpack).
src=$(unpack socat-1.8.1.3.tar.gz)
(cd "$src" && ./configure --disable-openssl --disable-readline --disable-libwrap LDFLAGS=-static >/dev/null \
    && make -j"$JOBS" socat >/dev/null)
install -m 755 "$src/socat" "$out/bin/socat"
strip "$out/bin/socat"
install -m 644 "$src/COPYING" "$out/licenses/socat-COPYING"
