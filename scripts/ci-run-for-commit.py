#!/usr/bin/env python3
"""Find the CI run that built a commit, and say whether its packages can be used.

    scripts/ci-run-for-commit.py --sha COMMIT [--repo OWNER/NAME]
        [--artifact NAME]... [--wait SECONDS] [--settle SECONDS] [--github-output FILE]

The release workflow asks before building anything (.github/workflows/release.yml),
and scripts/dev-fetch-ci-build.sh asks before downloading. Prints one JSON object:

    {"decision": "promote", "run_id": 123, "run_url": "...", "reason": "..."}

decision is one of
  promote  a CI run of exactly this commit succeeded and still has every asked artifact
  build    there is nothing to reuse (no run: a docs-only commit skips CI; the run was
           cancelled; the artifacts expired): build from source instead
  failed   CI ran for this commit and did not pass: fix or re-run CI first
  wait     a CI run of this commit has not finished (only without --wait, or when
           --wait ran out: then "timed_out" is true)

Only these runs count: the CI workflow file of this repository
(.github/workflows/ci.yml), started by a push to this repository (never a pull
request, so never code from a fork), for this exact commit id. Several pushes
of one commit (two branches) give several runs: one success is enough, and a
run still going is waited for before an older failure decides.

A tag is often pushed together with its commit: CI's run then appears a few
seconds after the release workflow starts. --settle SECONDS keeps asking that
long while there is no run at all, before "build" is the answer.

Uses `gh api` (GH_TOKEN in a workflow needs `actions: read`). The exit status is 0
whenever a decision was reached; 2 for bad arguments or when GitHub cannot be asked.
"""
import argparse, json, re, subprocess, sys, time

WORKFLOW_PATH = '.github/workflows/ci.yml'
DEFAULT_ARTIFACTS = ('package-x86_64-unsigned', 'package-aarch64-unsigned')
FAILED = ('failure', 'timed_out', 'startup_failure', 'action_required')


def eligible(run, repo, sha):
    """A run of our CI workflow, for this commit, pushed to this repository."""
    return (
        run.get('head_sha') == sha
        and run.get('event') == 'push'
        and (run.get('path') or '').split('@')[0] == WORKFLOW_PATH
        and (run.get('repository') or {}).get('full_name', '').lower() == repo.lower()
        and (run.get('head_repository') or {}).get('full_name', '').lower() == repo.lower()
    )


def decide(runs, artifacts_of, repo, sha, required):
    """The decision for these workflow runs. `artifacts_of(run_id)` lists a run's artifacts
    ({"name", "expired"}); it is only called for successful runs."""
    mine = sorted((r for r in runs if eligible(r, repo, sha)), key=lambda r: r.get('run_started_at') or '', reverse=True)
    if not mine:
        return {'decision': 'build', 'run_id': None, 'no_run': True,
                'reason': f'no CI run for {sha[:12]} (a docs-only commit skips CI)'}
    lacking = None
    for run in mine:
        if run.get('status') == 'completed' and run.get('conclusion') == 'success':
            have = {a['name'] for a in artifacts_of(run['id']) if not a.get('expired')}
            missing = [name for name in required if name not in have]
            if not missing:
                return {'decision': 'promote', 'run_id': run['id'], 'run_url': run.get('html_url'),
                        'reason': f'CI run {run["id"]} succeeded for {sha[:12]}'}
            lacking = lacking or (run, missing)
    running = [r for r in mine if r.get('status') != 'completed']
    if running:
        run = running[0]
        return {'decision': 'wait', 'run_id': run['id'], 'run_url': run.get('html_url'),
                'reason': f'CI run {run["id"]} is {run.get("status")}'}
    if lacking:
        run, missing = lacking
        return {'decision': 'build', 'run_id': None, 'run_url': run.get('html_url'),
                'reason': f'CI run {run["id"]} succeeded but no longer has {", ".join(missing)} (expired or never uploaded)'}
    failed = [r for r in mine if r.get('conclusion') in FAILED]
    if failed:
        run = failed[0]
        return {'decision': 'failed', 'run_id': run['id'], 'run_url': run.get('html_url'),
                'reason': f'CI run {run["id"]} ended with {run.get("conclusion")} for {sha[:12]}'}
    kinds = ', '.join(sorted({str(r.get('conclusion')) for r in mine}))
    return {'decision': 'build', 'run_id': None, 'run_url': mine[0].get('html_url'),
            'reason': f'the CI runs for {sha[:12]} did not finish ({kinds})'}


def gh_json(path):
    try:
        out = subprocess.run(['gh', 'api', '-H', 'Accept: application/vnd.github+json', path],
                             capture_output=True, text=True, timeout=60)
    except FileNotFoundError:
        raise SystemExit('ci-run-for-commit: the GitHub CLI (gh) is not installed or not on PATH')
    except subprocess.TimeoutExpired:
        raise RuntimeError('GitHub did not answer within 60 s')
    if out.returncode != 0:
        raise RuntimeError((out.stderr or out.stdout).strip()[-400:])
    return json.loads(out.stdout)


def ask(repo, sha, required):
    runs = gh_json(f'repos/{repo}/actions/runs?head_sha={sha}&event=push&per_page=100').get('workflow_runs', [])
    artifacts = lambda run_id: gh_json(f'repos/{repo}/actions/runs/{run_id}/artifacts?per_page=100').get('artifacts', [])
    return decide(runs, artifacts, repo, sha, required)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--sha', required=True, help='the full 40-digit commit id')
    parser.add_argument('--repo', help='OWNER/NAME (default: $GITHUB_REPOSITORY, or the checkout gh sees)')
    parser.add_argument('--artifact', action='append', help='an artifact the run must still have (default: both packages)')
    parser.add_argument('--wait', type=int, default=0, metavar='SECONDS', help='keep asking while a run is still going')
    parser.add_argument('--settle', type=int, default=0, metavar='SECONDS', help='keep asking this long while no run exists yet')
    parser.add_argument('--interval', type=int, default=15, metavar='SECONDS')
    parser.add_argument('--github-output', help='also append decision=, run_id=, reason= lines to this file')
    args = parser.parse_args()
    if not re.fullmatch(r'[0-9a-f]{40}', args.sha):
        parser.error('--sha must be a full commit id (40 hex digits)')
    import os
    repo = args.repo or os.environ.get('GITHUB_REPOSITORY')
    try:
        if not repo:
            repo = gh_json('repos/{owner}/{repo}')['full_name']
        required = tuple(args.artifact or DEFAULT_ARTIFACTS)
        deadline = time.monotonic() + max(args.wait, 0)
        settled = time.monotonic() + max(args.settle, 0)
        errors = 0
        while True:
            try:
                result = ask(repo, args.sha, required); errors = 0
            except RuntimeError as error:
                # One bad answer must not turn a release into a rebuild: ask again, a few times.
                errors += 1
                if errors >= 5 or time.monotonic() >= deadline:
                    raise
                print(f'GitHub: {error}; asking again', file=sys.stderr, flush=True)
                time.sleep(args.interval); continue
            if result.get('no_run') and time.monotonic() < settled:
                print(f'no CI run for {args.sha[:12]} yet; asking again', file=sys.stderr, flush=True)
                time.sleep(min(args.interval, 10)); continue
            if result['decision'] != 'wait' or time.monotonic() >= deadline:
                break
            left = int(deadline - time.monotonic())
            print(f'waiting: {result["reason"]} ({left} s left) {result.get("run_url") or ""}', file=sys.stderr, flush=True)
            time.sleep(min(args.interval, max(left, 1)))
    except RuntimeError as error:
        print(f'ci-run-for-commit: cannot ask GitHub: {error}', file=sys.stderr)
        return 2
    if result['decision'] == 'wait' and args.wait:
        result['timed_out'] = True
        result['reason'] += f', still not finished after {args.wait} s'
    result.update(repo=repo, sha=args.sha)
    print(json.dumps(result))
    if args.github_output:
        with open(args.github_output, 'a') as out:
            out.write(f'decision={result["decision"]}\nrun_id={result.get("run_id") or ""}\nreason={result["reason"]}\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
