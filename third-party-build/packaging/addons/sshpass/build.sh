#!/usr/bin/env bash
# Fills STAGE with the sshpass add-on: bin/sshpass, fully static, built from the
# tarballs pinned in recipe.json (compile.sh says how), and the licence texts.
#
#   packaging/addons/sshpass/build.sh x86_64|aarch64 STAGE    (scripts/build-addon.sh runs this)
#
# The work is in ../musl/static-build.sh, shared by the static add-ons.
set -euo pipefail
[ $# -eq 2 ] || { echo "Usage: $0 x86_64|aarch64 STAGE" >&2; exit 2; }
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
exec bash "$here/../musl/static-build.sh" "$here" "$1" "$2"
