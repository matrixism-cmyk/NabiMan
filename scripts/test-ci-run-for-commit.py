#!/usr/bin/env python3
"""The promote-or-build decision of scripts/ci-run-for-commit.py, without GitHub."""
import importlib.util, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('ci_run', ROOT / 'scripts/ci-run-for-commit.py')
ci = importlib.util.module_from_spec(spec); spec.loader.exec_module(ci)

REPO = 'owner/NabiMan'; SHA = 'a' * 40; OTHER = 'b' * 40
BOTH = ('package-x86_64-unsigned', 'package-aarch64-unsigned')


def run(run_id, conclusion='success', status='completed', **changes):
    value = {'id': run_id, 'head_sha': SHA, 'event': 'push', 'path': '.github/workflows/ci.yml', 'status': status,
             'conclusion': conclusion if status == 'completed' else None, 'run_started_at': f'2026-12-04T00:00:{run_id:02d}Z',
             'repository': {'full_name': REPO}, 'head_repository': {'full_name': REPO}, 'html_url': f'https://example/{run_id}'}
    value.update(changes); return value


def decide(runs, artifacts=None, required=BOTH):
    asked = []
    def artifacts_of(run_id):
        asked.append(run_id)
        return (artifacts or {}).get(run_id, [{'name': name, 'expired': False} for name in BOTH])
    result = ci.decide(runs, artifacts_of, REPO, SHA, required)
    return result['decision'], result.get('run_id'), asked


# Nothing to reuse: build.
assert decide([])[:2] == ('build', None)
assert decide([run(1, head_sha=OTHER)])[:2] == ('build', None), 'another commit'
assert decide([run(1, 'cancelled')])[:2] == ('build', None), 'cancelled by a newer push'
assert decide([run(1, 'skipped')])[:2] == ('build', None)
# Never a pull request, a fork, or another workflow, whatever it concluded.
assert decide([run(1, event='pull_request')])[:2] == ('build', None)
assert decide([run(1, event='pull_request_target')])[:2] == ('build', None)
assert decide([run(1, event='workflow_dispatch')])[:2] == ('build', None)
assert decide([run(1, head_repository={'full_name': 'stranger/NabiMan'})])[:2] == ('build', None)
assert decide([run(1, head_repository=None)])[:2] == ('build', None), 'a deleted fork'
assert decide([run(1, repository={'full_name': 'stranger/NabiMan'}, head_repository={'full_name': 'stranger/NabiMan'})])[:2] == ('build', None)
assert decide([run(1, path='.github/workflows/other.yml')])[:2] == ('build', None)
assert decide([run(1, path='.github/workflows/ci.yml@refs/heads/x')])[:2] == ('promote', 1)
# A success with both packages: promote; artifacts are only asked of successful runs.
assert decide([run(1)]) == ('promote', 1, [1])
assert decide([run(1, 'failure'), run(2)])[:2] == ('promote', 2), 'the same commit pushed to two branches'
assert decide([run(2, 'failure'), run(1)]) == ('promote', 1, [1])
assert decide([run(1, repository={'full_name': 'Owner/nabiman'}, head_repository={'full_name': 'OWNER/NABIMAN'})])[:2] == ('promote', 1)
# Expired or missing packages: build, not fail.
expired = {1: [{'name': BOTH[0], 'expired': True}, {'name': BOTH[1], 'expired': False}]}
assert decide([run(1)], expired)[:2] == ('build', None)
assert decide([run(1)], {1: [{'name': BOTH[0], 'expired': False}]})[:2] == ('build', None), 'no aarch64 package'
assert decide([run(1)], {1: [{'name': BOTH[0], 'expired': False}]}, required=BOTH[:1])[:2] == ('promote', 1), 'the dev box asks for x86_64 only'
assert decide([run(1), run(2)], {2: []})[:2] == ('promote', 1), 'an older run still has them'
# Still running: wait, even beside an older failure; a finished success wins over it.
assert decide([run(1, status='in_progress')])[:2] == ('wait', 1)
assert decide([run(1, status='queued')])[:2] == ('wait', 1)
assert decide([run(1, 'failure'), run(2, status='in_progress')])[:2] == ('wait', 2)
assert decide([run(1), run(2, status='in_progress')])[:2] == ('promote', 1)
assert decide([run(1, status='in_progress'), run(2)], {2: []})[:2] == ('wait', 1), 'the going run may still bring packages'
# CI ran and did not pass: neither promote nor a silent rebuild.
assert decide([run(1, 'failure')])[:2] == ('failed', 1)
assert decide([run(1, 'timed_out')])[:2] == ('failed', 1)
assert decide([run(1, 'cancelled'), run(2, 'failure')])[:2] == ('failed', 2)
assert decide([run(1, 'failure'), run(2, 'cancelled')])[:2] == ('failed', 1)
print('PASS: promote only from a successful push run of this repository for this commit with unexpired packages; '
      'wait for a going run; fail on a failed one; otherwise build.')
