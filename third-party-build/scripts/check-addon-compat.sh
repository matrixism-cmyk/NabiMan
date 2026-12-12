#!/usr/bin/env bash
# Proves that an add-on archive works on the oldest distributions NabiMan
# supports, the way the installer will use it.
#
#   scripts/check-addon-compat.sh addons-out/rhwp-0.8.7-1-linux-x86_64.tar.gz
#   scripts/check-addon-compat.sh ARCHIVE --native   # no containers: this host only
#
# The archive must be the one its recipe describes (scripts/addons-index.py
# compat checks the format, the manifest and package.json first). Then, for
# every ELF file in a program archive:
#   - no RPATH or RUNPATH other than $ORIGIN-relative ones (an absolute path
#     would load libraries from a place the add-on does not own);
#   - every NEEDED library is in the recipe's compat.needed list;
#   - no glibc symbol newer than the recipe's requires.glibc (2.28).
# A static program (the recipe's compat.static: tmux, socat, sshpass) must
# instead have no program interpreter and no NEEDED library at all.
# An add-on that brings libraries of its own (compat.own_libraries:
# LibreOffice) may also need any file of its archive, the host libraries its
# entry names (requires.host_libraries) and, for parts that are never loaded,
# the recipe's compat.optional.
# And each tool answers its probe (`--version`) with exit code 0 as an
# unprivileged user with an empty environment, as the installer's self-test
# asks, inside Rocky Linux 8 (glibc 2.28) and Ubuntu 22.04 containers with
# nothing installed. The images are the ones scripts/check-release-compat.sh
# pins by digest (one list, there).
# An add-on that names host libraries is not run in those two images but in
# the ones its recipe lists (compat.images), with scripts/addon-host-check.sh:
# what a bare image lacks, that the named packages are enough, and that it
# converts documents there as an unprivileged user (see that script).
# A data archive has nothing to run: the format check is all there is.
set -euo pipefail

[ $# -ge 1 ] || { echo "Usage: $0 ARCHIVE.tar.gz [--native]" >&2; exit 2; }
archive=$(realpath "$1"); native=${2:-}
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

# ADDON_RECIPES: another recipes directory (tests); default packaging/addons.
facts=$(python3 "$repo_root/scripts/addons-index.py" compat "$archive" ${ADDON_RECIPES:+--recipes "$ADDON_RECIPES"})
fact() { printf '%s\n' "$facts" | sed -n "s/^$1 //p"; }
id=$(fact id); kind=$(fact kind); max_glibc=$(fact glibc)
echo "$(basename "$archive"): $id ($kind), format, manifest and package.json are what the recipe says"
if [ "$kind" = data ]; then
    echo "Add-on compatibility passed: $id is data, nothing to run"
    exit 0
fi
static=$(fact static)
[ "$static" = yes ] || [[ "$max_glibc" =~ ^[0-9]+\.[0-9]+$ ]] || { echo "$id: the recipe names no glibc version" >&2; exit 1; }
mapfile -t allowed < <(fact needed; fact optional; fact host | cut -d' ' -f1)
mapfile -t tools < <(fact tool)
mapfile -t host_images < <(fact image)
own=$(fact own)

stage=$(mktemp -d); trap 'rm -rf "$stage"' EXIT
tar -C "$stage" -xzf "$archive"
chmod -R a+rX "$stage"
# The names of the add-on's own files: a library among them is found beside the program ($ORIGIN).
find "$stage/$id" -type f -printf '%f\n' | sort -u > "$stage/own-files"

status=0
while IFS= read -r -d '' file; do
    [ "$(head -c 4 "$file" | od -An -c | tr -d ' ')" = '177ELF' ] || continue
    name=${file#"$stage/"}
    dynamic=$(readelf -d "$file" 2>/dev/null || true)
    while IFS= read -r path; do
        [ -n "$path" ] || continue
        IFS=: read -r -a parts <<< "$path"
        for part in "${parts[@]}"; do
            case "$part" in
                '$ORIGIN'|'$ORIGIN'/*|'${ORIGIN}'|'${ORIGIN}'/*) ;;
                *) echo "$name: RPATH/RUNPATH '$part' is not relative to \$ORIGIN" >&2; status=1 ;;
            esac
        done
    done < <(printf '%s\n' "$dynamic" | sed -n 's/.*(\(RPATH\|RUNPATH\)).*\[\(.*\)\]$/\2/p')
    while IFS= read -r library; do
        [ -n "$library" ] || continue
        found=0
        for ok in "${allowed[@]}"; do if [ "$ok" = "$library" ]; then found=1; fi; done
        if [ "$found" -eq 0 ] && [ "$own" = yes ] && grep -qxF "$library" "$stage/own-files"; then found=1; fi
        if [ "$found" -eq 0 ]; then echo "$name: needs $library, which the recipe does not allow (compat.needed)" >&2; status=1; fi
    done < <(printf '%s\n' "$dynamic" | sed -n 's/.*(NEEDED).*\[\(.*\)\]$/\1/p')
    if [ "$static" = yes ]; then
        if readelf -lW "$file" 2>/dev/null | grep -q 'INTERP'; then echo "$name: asks for a program interpreter, so it is not static" >&2; status=1; fi
        if printf '%s\n' "$dynamic" | grep -q '(NEEDED)'; then echo "$name: is not static (it needs a shared library)" >&2; status=1; fi
        echo "$name: static"
        continue
    fi
    needs=$(objdump -T "$file" 2>/dev/null | grep -o 'GLIBC_[0-9.]*' | sort -Vu | tail -n1 || true)
    if [ "$own" != yes ]; then echo "$name: highest glibc symbol version ${needs:-none (static)}"; fi
    ceiling=$(printf '%s\n%s\n' "${needs#GLIBC_}" "${ceiling:-0}" | sort -V | tail -n1)
    highest=$(printf '%s\n%s\n' "${needs#GLIBC_}" "$max_glibc" | sort -V | tail -n1)
    if [ -n "$needs" ] && [ "$highest" != "$max_glibc" ]; then
        echo "$name needs $needs: newer than glibc $max_glibc" >&2; status=1
    fi
done < <(find "$stage/$id" -type f -print0)
[ "$status" -eq 0 ] || exit 1
if [ "$own" = yes ]; then echo "$id: $(wc -l < "$stage/own-files") files; highest glibc symbol version of any of them: ${ceiling:-none}"; fi

# An add-on that needs libraries of the operating system: proven in the images its recipe names.
if [ "${#host_images[@]}" -gt 0 ]; then
    read -r tool_name tool_path _ <<< "${tools[0]}"
    [[ "$tool_path" =~ ^[A-Za-z0-9._/+-]+$ ]] || { echo "$tool_name: path has characters this check does not run" >&2; exit 1; }
    fact host > "$stage/hosts"
    fact optional > "$stage/optional"
    mkdir "$stage/samples"
    python3 "$repo_root/packaging/addons/$id/samples.py" "$stage/samples"
    cp "$repo_root/scripts/addon-host-check.sh" "$stage/host-check.sh"
    chmod -R a+rX "$stage"
    summary=${GITHUB_STEP_SUMMARY:-/dev/null}
    report() {   # IMAGE, the script's output on stdin
        tee "$stage/said" | grep -v '^RESULT|' || true
        { echo "#### $id on \`$1\` ($(uname -m))"; echo; echo '| | |'; echo '|---|---|'; sed -n 's/^RESULT|\([^|]*\)|\(.*\)$/| \1 | \2 |/p' "$stage/said"; echo; } | tee -a "$summary"
    }
    if [ "$native" = --native ]; then
        bash "$stage/host-check.sh" "$stage/$id" "$tool_path" "$max_glibc" runs "$stage/hosts" "$stage/optional" "$stage/samples" | report "this host"
        echo "Add-on compatibility passed on this host only: $id, glibc >= $max_glibc with its host libraries"
        exit 0
    fi
    command -v docker >/dev/null || { echo "docker is required (or pass --native)" >&2; exit 1; }
    for line in "${host_images[@]}"; do
        read -r image expect <<< "$line"
        [[ "$image" =~ ^[a-z0-9./_-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || { echo "image not pinned by digest: $image" >&2; exit 1; }
        echo "--- ${image%%@*} (expected: $expect)"
        # The registry answers 5xx now and then: asked up to three times before the check itself starts.
        for attempt in 1 2 3; do docker pull -q "$image" >/dev/null && break; [ "$attempt" -lt 3 ] || { echo "cannot pull $image" >&2; exit 1; }; sleep 20; done
        docker run --rm -v "$stage":/pkg:ro "$image" bash /pkg/host-check.sh "/pkg/$id" "$tool_path" "$max_glibc" "$expect" /pkg/hosts /pkg/optional /pkg/samples | report "${image%%@*}"
    done
    echo "Add-on compatibility passed: $id, glibc >= $max_glibc, with its host libraries in ${host_images[*]%%@*}"
    exit 0
fi

# Runs inside each distribution, as nobody, with nothing installed.
{
    echo 'set -eu'
    echo '(. /etc/os-release 2>/dev/null && echo "== $PRETTY_NAME, $(ldd --version 2>&1 | head -n1), uid $(id -u)")'
    echo 'cd /'
    for tool in "${tools[@]}"; do
        read -r name path probe <<< "$tool"
        [[ "$path" =~ ^[A-Za-z0-9._/+-]+$ ]] && [[ "$probe" =~ ^[A-Za-z0-9._\ -]+$ ]] || { echo "$name: path or probe has characters this check does not run" >&2; exit 1; }
        printf 'if ldd "$1/%s" 2>&1 | grep -E "not found|GLIBC_"; then echo "%s cannot be loaded here" >&2; exit 1; fi\n' "$path" "$name"
        printf 'said=$(env -i PATH=/usr/bin:/bin LC_ALL=C "$1/%s" %s) || { echo "%s %s failed" >&2; exit 1; }\n' "$path" "$probe" "$name" "$probe"
        printf 'echo "%s %s: $said"\n' "$name" "$probe"
    done
} > "$stage/probe.sh"
chmod a+r "$stage/probe.sh"

if [ "$native" = --native ]; then
    bash "$stage/probe.sh" "$stage/$id"
    echo "Add-on compatibility passed on this host only: $id, $([ "$static" = yes ] && echo static || echo "glibc <= $max_glibc")"
    exit 0
fi
mapfile -t images < <(sed -n '/^COMPAT_IMAGES=(/,/^)/p' "$repo_root/scripts/check-release-compat.sh" | grep -oE "'[^']+'" | tr -d "'")
[ "${#images[@]}" -ge 2 ] || { echo "scripts/check-release-compat.sh names no images" >&2; exit 1; }
command -v docker >/dev/null || { echo "docker is required (or pass --native)" >&2; exit 1; }
for image in "${images[@]}"; do
    [[ "$image" =~ ^[a-z0-9./_-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || { echo "image not pinned by digest: $image" >&2; exit 1; }
    echo "--- ${image%%@*}"
    docker run --rm --network none --user 65534:65534 -v "$stage":/pkg:ro "$image" bash /pkg/probe.sh "/pkg/$id"
done
echo "Add-on compatibility passed: $id, $([ "$static" = yes ] && echo static || echo "glibc <= $max_glibc"), answers in ${images[*]%%@*}"

