# shellcheck shell=bash disable=SC2154
# tmux, static: libevent and ncurses (wide characters) are built here and
# linked in. Sourced by ../musl/inner.sh (CC, JOBS, dep, out, unpack).
#
# ncurses is built twice. The first build is only for its own tic and
# infocmp, which the second uses to compile the terminal descriptions of
# --with-fallbacks into the library: tmux then starts on a host that has no
# terminfo database for the terminal it is attached from (a minimal container,
# a server without ncurses-base). A description the host does have still wins.

fallbacks=xterm-256color,xterm,tmux-256color,tmux,screen-256color,screen,linux,vt100,vt220,ansi,dumb
terminfo_dirs=/etc/terminfo:/lib/terminfo:/usr/share/terminfo:/usr/lib/terminfo
ncurses_options=(--without-shared --without-debug --without-ada --without-cxx --without-cxx-binding
    --without-manpages --without-tests --enable-widec --disable-stripping --without-gpm
    --with-default-terminfo-dir=/usr/share/terminfo --with-terminfo-dirs="$terminfo_dirs")

src=$(unpack libevent-2.1.13-stable.tar.gz)
(cd "$src" && ./configure --prefix="$dep" --disable-shared --enable-static --disable-openssl --disable-mbedtls \
    --disable-samples --disable-libevent-regress --disable-debug-mode >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null)
install -m 644 "$src/LICENSE" "$out/licenses/libevent-LICENSE"
echo "libevent: built"

src=$(unpack ncurses-6.6.tar.gz)
install -m 644 "$src/COPYING" "$out/licenses/ncurses-COPYING"
mv "$src" "$build/ncurses-tools"
(cd "$build/ncurses-tools" && ./configure --prefix="$build/ncurses-tools-prefix" "${ncurses_options[@]}" >/dev/null \
    && make -j"$JOBS" -C include >/dev/null && make -j"$JOBS" -C ncurses >/dev/null && make -j"$JOBS" -C progs tic infocmp >/dev/null)
tools=$build/ncurses-tools/progs
"$tools/tic" -V
src=$(unpack ncurses-6.6.tar.gz)
(cd "$src" && ./configure --prefix="$dep" "${ncurses_options[@]}" --without-progs \
    --with-fallbacks="$fallbacks" --with-tic-path="$tools/tic" --with-infocmp-path="$tools/infocmp" \
    --enable-pc-files --with-pkg-config-libdir="$dep/lib/pkgconfig" >/dev/null \
    && make -j"$JOBS" >/dev/null && make install.libs >/dev/null)
echo "ncurses: built with fallbacks $fallbacks"

src=$(unpack tmux-3.8a.tar.gz)
(cd "$src" && PKG_CONFIG_LIBDIR="$dep/lib/pkgconfig" PKG_CONFIG_PATH='' ./configure --prefix=/usr --sysconfdir=/etc \
    --enable-static --enable-sixel --disable-utempter --disable-systemd --disable-utf8proc \
    CPPFLAGS="-I$dep/include -I$dep/include/ncursesw" LDFLAGS="-L$dep/lib" >/dev/null \
    && make -j"$JOBS" >/dev/null)
install -m 755 "$src/tmux" "$out/bin/tmux"
strip "$out/bin/tmux"
install -m 644 "$src/COPYING" "$out/licenses/tmux-COPYING"
