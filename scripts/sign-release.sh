#!/usr/bin/env bash
# Signs every file of a release with minisign and checks each signature with
# the public key the release is published under.
#
#   scripts/sign-release.sh RELEASE_DIR TAG SECRET_KEY_FILE PUBLIC_KEY_FILE
#
# RELEASE_DIR holds both packages with their checksum, SBOM, manifest,
# inventory and licence files, verify-release.py and release-index.json; this
# adds the repository's install.sh and one .minisig per file. The trusted
# comment is signed too: installers check `file:` and show `version:`.
# MINISIGN_PASSWORD (environment), when set, unlocks the key.
#
# The release workflow's publish job runs this with the real key
# (docs/release/nabiman-release.pub); its rehearsal (workflow_dispatch) runs
# the same script with a key made and thrown away inside the job.
set -euo pipefail

[ $# -eq 4 ] || { echo "Usage: $0 RELEASE_DIR TAG SECRET_KEY_FILE PUBLIC_KEY_FILE" >&2; exit 2; }
release=$(cd "$1" && pwd); tag=$2; key=$(realpath "$3"); public=$(realpath "$4")
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not a release tag: $tag" >&2; exit 2; }
command -v minisign >/dev/null || { echo "minisign is required" >&2; exit 1; }

cp "$repo_root/install.sh" "$release/install.sh"
cd "$release"
for arch in x86_64 aarch64; do
    for suffix in "" .sha256 .cdx.json .manifest.json .inventory.json .licenses.json; do
        [ -f "nabiman-linux-$arch.tar.gz$suffix" ] || { echo "missing nabiman-linux-$arch.tar.gz$suffix" >&2; exit 1; }
    done
    sha256sum -c --quiet "nabiman-linux-$arch.tar.gz.sha256"
done
for f in release-index.json verify-release.py install.sh; do
    [ -f "$f" ] || { echo "missing $f" >&2; exit 1; }
done
rm -f -- *.minisig
signed=0
for f in *.tar.gz *.sha256 *.cdx.json *.manifest.json *.inventory.json *.licenses.json release-index.json verify-release.py install.sh; do
    if [ -n "${MINISIGN_PASSWORD:-}" ]; then
        printf '%s\n' "$MINISIGN_PASSWORD" | minisign -S -s "$key" -m "$f" -t "nabiman version:$tag file:$f" >/dev/null
    else
        minisign -S -s "$key" -m "$f" -t "nabiman version:$tag file:$f" </dev/null >/dev/null
    fi
    signed=$((signed + 1))
done

# Nothing leaves unsigned or signed for another name or version.
for f in *; do
    case "$f" in *.minisig) continue ;; esac
    [ -f "$f.minisig" ] || { echo "$f was not signed" >&2; exit 1; }
    minisign -V -q -p "$public" -m "$f"
    grep -Fxq "trusted comment: nabiman version:$tag file:$f" "$f.minisig" || { echo "$f.minisig names another file or version" >&2; exit 1; }
done
for a in nabiman-linux-*.tar.gz; do
    python3 "$repo_root/scripts/verify-release.py" "$a" --public-key-file "$public" --require-signature
done
echo "Signed and verified $signed files of $tag"
