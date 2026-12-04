#!/usr/bin/env python3
"""What scripts/check-advisories.py reports, from recorded tool output (no network)."""
import importlib.util, json, pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('check_advisories', ROOT / 'scripts/check-advisories.py')
ca = importlib.util.module_from_spec(spec); spec.loader.exec_module(ca)

# cargo-deny --format json: errors are findings, warnings and notes are not.
diagnostics = [
    {'type': 'diagnostic', 'fields': {'code': 'yanked', 'severity': 'error', 'message': 'detected yanked crate (try `cargo update -p pin-project-lite`)',
                                      'labels': [{'span': 'pin-project-lite 0.2.17 registry+https://github.com/rust-lang/crates.io-index'}]}},
    {'type': 'diagnostic', 'fields': {'code': 'vulnerability', 'severity': 'error', 'message': 'x',
                                      'advisory': {'id': 'RUSTSEC-2099-0001', 'title': 'Something bad', 'url': 'https://example/advisory', 'package': 'demo'},
                                      'labels': [{'span': 'demo 1.2.3 registry+https://github.com/rust-lang/crates.io-index'}]}},
    {'type': 'diagnostic', 'fields': {'code': 'unmaintained', 'severity': 'warning', 'message': 'ignored elsewhere', 'labels': []}},
    {'type': 'diagnostic', 'fields': {'code': 'advisory-not-detected', 'severity': 'note', 'message': 'n', 'labels': []}},
    {'type': 'summary', 'fields': {'advisories': {'errors': 2}}},
]
rows = ca.cargo_findings(diagnostics)
assert [(r['kind'], r['id'], r['what']) for r in rows] == [('yanked', '-', 'pin-project-lite 0.2.17'), ('vulnerability', 'RUSTSEC-2099-0001', 'demo 1.2.3')], rows
assert 'cargo update -p pin-project-lite' in rows[0]['action'] and 'update `demo`' in rows[1]['action']


def report(*advisories):
    """An `npm audit --json` report: (package, GHSA id, severity) reached through a dependent."""
    vulnerabilities = {}
    for package, key, severity in advisories:
        vulnerabilities[package] = {'name': package, 'severity': severity, 'via': [
            {'name': package, 'severity': severity, 'title': 'T ' + key, 'url': 'https://github.com/advisories/' + key, 'range': '<2'}]}
        vulnerabilities['uses-' + package] = {'name': 'uses-' + package, 'severity': severity, 'via': [package]}
    return {'vulnerabilities': vulnerabilities}


known = [{'id': 'GHSA-aaaa', 'package': 'glob', 'scope': 'dev', 'reason': 'r'}, {'id': 'GHSA-gone', 'package': 'old', 'scope': 'dev', 'reason': 'r'}]
everything = ca.npm_advisories(report(('glob', 'GHSA-aaaa', 'moderate'), ('left-pad', 'GHSA-bbbb', 'low')))
assert set(everything) == {'GHSA-aaaa', 'GHSA-bbbb'}
# A known dev-only advisory passes; an unknown one fails whatever its severity; a stale entry is a note.
rows, notes = ca.npm_findings(everything, {}, known)
assert [(r['id'], r['kind']) for r in rows] == [('GHSA-bbbb', 'npm low (dev only)')], rows
assert len(notes) == 1 and 'GHSA-gone' in notes[0]
# The known dev-only advisory reaching what ships fails again.
rows, _ = ca.npm_findings(everything, {'GHSA-aaaa': everything['GHSA-aaaa']}, known)
assert [(r['id'], r['kind']) for r in rows] == [('GHSA-aaaa', 'npm moderate (ships)'), ('GHSA-bbbb', 'npm low (dev only)')], rows
assert 'now in a production dependency' in rows[0]['title']
assert ca.npm_findings({}, {}, [])[0] == []
# The accepted list of this repository is well formed, and every entry gives its reason.
accepted = json.loads((ROOT / 'frontend/audit-known.json').read_text())['known']
assert all(e['id'].startswith('GHSA-') and e['scope'] in ('dev', 'any') and len(e['reason']) > 40 for e in accepted)
assert len({e['id'] for e in accepted}) == len(accepted)
text = ca.markdown(ca.cargo_findings(diagnostics), rows, notes, [])
assert '**4 to look at.**' in text and '[RUSTSEC-2099-0001](https://example/advisory)' in text and 'Tidy up' in text
assert 'Nothing new' in ca.markdown([], [], [], [])
print('PASS: the strict advisory check reports yanked crates, cargo-deny errors and npm advisories outside the accepted list, '
      'and nothing that is accepted with a reason.')
