#!/usr/bin/env bash
# Fetches the x86_64 build that CI made of a commit, instead of building it here
# (a cold release build takes about 20 minutes on the dev box).
#
#   scripts/dev-fetch-ci-build.sh <commit-or-branch> <out-dir>
#   scripts/dev-fetch-ci-build.sh claude/server-management-dashboard-RcgD9 /tmp/nabiman-ci-build
#
# 1. Resolves the argument to a commit of this repository (a local name, else
#    origin/<name>). The checkout may be at another commit or have local
#    changes: the package is compared with that commit's files (git archive).
# 2. Waits for the successful CI run of exactly that commit (progress every
#    20 s; NABIMAN_CI_WAIT seconds at most, default 2400), then downloads its
#    artifact package-x86_64-unsigned with gh.
# 3. Verifies it (scripts/verify-ci-package.py: checksum, manifest of every
#    file, version, packaging files equal to that commit's, and the commit the
#    binaries report with --version).
# 4. Writes nabiman-server, nabiman-privileged-helper, nabiman-recovery and
#    static/ into <out-dir> (which must not exist or be empty). Nothing else:
#    it does not install, restart or touch /workspace/nabiman/bin. Deploying
#    from <out-dir> stays a deliberate, separate step.
#
# The package is unsigned (signing happens only in the release workflow). What
# says it is the right build: GitHub served it as the artifact of this
# repository's CI run for this commit, and the checks above.
#
# Exit status: 0 fetched; 1 CI failed, no such run or artifact, or a check
# failed; 2 usage, gh missing or not logged in, unknown commit.
set -euo pipefail

ARTIFACT='package-x86_64-unsigned'
ASSET='nabiman-linux-x86_64.tar.gz'
die() { echo "dev-fetch-ci-build: $2" >&2; exit "$1"; }

[ $# -eq 2 ] || die 2 "usage: $0 <commit-or-branch> <out-dir>"
want=$1; out=$2
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
[ "$(uname -m)" = x86_64 ] || die 2 "this fetches the x86_64 package; this machine is $(uname -m)"
command -v gh >/dev/null || die 2 "the GitHub CLI (gh) is not on PATH (on the dev box: /workspace/opt/gh/bin)"
gh auth status >/dev/null 2>&1 || die 2 "gh is not logged in: run 'gh auth login' (or set GH_TOKEN)"

commit=$(git -C "$repo_root" rev-parse --verify --quiet "$want^{commit}" \
    || git -C "$repo_root" rev-parse --verify --quiet "origin/$want^{commit}") \
    || die 2 "'$want' is not a commit or branch of this repository (git fetch first?)"
repo=$(cd "$repo_root" && gh repo view --json nameWithOwner -q .nameWithOwner) || die 2 "gh cannot tell which GitHub repository this checkout belongs to"

if [ -e "$out" ]; then
    [ -d "$out" ] && [ -z "$(ls -A "$out")" ] || die 2 "$out exists and is not an empty directory"
fi
mkdir -p "$out"; out=$(cd "$out" && pwd)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT

echo "Looking for the CI run of ${commit:0:12} in $repo" >&2
answer=$(python3 "$repo_root/scripts/ci-run-for-commit.py" --repo "$repo" --sha "$commit" --artifact "$ARTIFACT" \
    --settle 60 --wait "${NABIMAN_CI_WAIT:-2400}" --interval 20) || die 2 "could not ask GitHub about the CI runs"
field() { python3 -c 'import json,sys; print(json.loads(sys.argv[1]).get(sys.argv[2]) or "")' "$answer" "$1"; }
decision=$(field decision); run_id=$(field run_id); reason=$(field reason); url=$(field run_url)
case "$decision" in
    promote) ;;
    failed) die 1 "CI failed for ${commit:0:12}: $reason. See $url (re-run the failed jobs, or build locally for an urgent fix)" ;;
    wait) die 1 "CI has not finished for ${commit:0:12}: $reason. See $url" ;;
    *) die 1 "no CI build to fetch for ${commit:0:12}: $reason. Push the commit to a branch CI runs on, or build locally" ;;
esac

echo "Downloading $ARTIFACT of CI run $run_id ($url)" >&2
mkdir "$work/artifact"
gh run download "$run_id" --repo "$repo" --name "$ARTIFACT" --dir "$work/artifact" \
    || die 1 "could not download $ARTIFACT of run $run_id"
# An older CI wrote a one-package index beside the package; it is not part of it.
rm -f "$work/artifact/release-index.json"
# That commit's own files, whatever this checkout holds right now.
mkdir "$work/source"
git -C "$repo_root" archive "$commit" packaging scripts/verify-release.py scripts/management-recovery.py \
    nabiman.service LICENSE backend/Cargo.toml | tar -x -C "$work/source"
version="v$(sed -n 's/^version = "\(.*\)"$/\1/p' "$work/source/backend/Cargo.toml" | head -n1)"
python3 "$repo_root/scripts/verify-ci-package.py" "$work/artifact" --arch x86_64 --commit "$commit" --version "$version" \
    --require-run --source "$work/source" --extract-to "$work/package" > "$work/proof.json" || die 1 "the downloaded package did not pass verification"

package="$work/package/nabiman"
for name in nabiman-server nabiman-privileged-helper nabiman-recovery; do
    install -m 755 "$package/$name" "$out/$name"
done
cp -a "$package/static" "$out/static"
[ -f "$out/static/index.html" ] || die 1 "the package has no static/index.html"

echo "Fetched the CI build of ${commit:0:12} ($version) into $out:" >&2
"$out/nabiman-server" --version >&2
"$out/nabiman-privileged-helper" --version >&2
echo "  $ASSET sha256 $(cut -d' ' -f1 "$work/artifact/$ASSET.sha256"), CI run $run_id" >&2
echo "Nothing was installed or restarted." >&2
