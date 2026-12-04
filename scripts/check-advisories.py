#!/usr/bin/env python3
"""The full, strict dependency advisory check: everything that is new fails.

    scripts/check-advisories.py [--summary FILE] [--skip-cargo] [--skip-npm]

Run every day by .github/workflows/advisories.yml and, without blocking, on every
push by CI's `advisories-strict` job. What blocks a push or a release is
narrower (real vulnerabilities only; docs/security/dependencies.md): this
check exists so that the rest is seen within a day instead of at release time.

Backend (cargo-deny, backend/deny.toml): every advisory is an error here,
including the kinds the blocking CI job only warns about: yanked crates
(`-D yanked` here; deny.toml says warn) and unmaintained or notice advisories
(errors by default; the blocking job passes `-W unmaintained -W notice`). An
advisory with a reasoned entry in deny.toml's `ignore` stays accepted. (Do not
add `-D unmaintained`: it would also turn the ignored ones back into errors.)

Frontend (npm audit, all dependencies, every severity): each advisory must be
listed in frontend/audit-known.json with its reason, and one listed as
`"scope": "dev"` must not have reached a production dependency.

Writes what to update as Markdown to --summary (default $GITHUB_STEP_SUMMARY, else
stdout), prints GitHub `::error` annotations, and exits 1 when anything is new.
"""
import argparse, hashlib, json, os, pathlib, platform, shutil, subprocess, sys, tarfile, tempfile, urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
CARGO_DENY = '0.22.3'
CARGO_DENY_SHA256 = {
    'x86_64': 'f035cdae94653ba549241b4ef9e442b35649e9f7f5c1ee462381571763a9ff8c',
}


def cargo_deny():
    """A cargo-deny binary: the one on PATH, else the pinned release (checked by hash)."""
    found = shutil.which('cargo-deny')
    if found:
        return found
    arch = platform.machine()
    if arch not in CARGO_DENY_SHA256:
        raise SystemExit(f'check-advisories: install cargo-deny {CARGO_DENY} (no pinned download for {arch})')
    cache = pathlib.Path(os.environ.get('RUNNER_TEMP') or tempfile.gettempdir()) / f'cargo-deny-{CARGO_DENY}'
    binary = cache / 'cargo-deny'
    if not binary.is_file():
        name = f'cargo-deny-{CARGO_DENY}-{arch}-unknown-linux-musl'
        url = f'https://github.com/EmbarkStudios/cargo-deny/releases/download/{CARGO_DENY}/{name}.tar.gz'
        with urllib.request.urlopen(url, timeout=120) as response:
            data = response.read()
        if hashlib.sha256(data).hexdigest() != CARGO_DENY_SHA256[arch]:
            raise SystemExit(f'check-advisories: {url} does not have the pinned SHA-256')
        cache.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            archive = pathlib.Path(tmp) / 'cargo-deny.tar.gz'; archive.write_bytes(data)
            with tarfile.open(archive) as package:
                member = package.getmember(f'{name}/cargo-deny')
                binary.write_bytes(package.extractfile(member).read())
        binary.chmod(0o755)
    return str(binary)


def cargo_findings(diagnostics):
    """Rows for the error diagnostics of `cargo deny --format json check advisories`."""
    rows = []
    for item in diagnostics:
        fields = item.get('fields') or {}
        if item.get('type') != 'diagnostic' or fields.get('severity') != 'error':
            continue
        advisory = fields.get('advisory') or {}
        span = next((label.get('span', '') for label in fields.get('labels') or []), '')
        crate = ' '.join(span.split()[:2]) or advisory.get('package') or '?'
        code = fields.get('code') or 'advisory'
        name = crate.split()[0]
        if code == 'yanked':
            action = f'`cargo update -p {name}` (the locked version was withdrawn by its author)'
        elif code in ('unmaintained', 'notice', 'unsound'):
            action = 'plan a replacement, or add a reasoned `ignore` entry to backend/deny.toml'
        else:
            action = f'update `{name}` to a fixed version; ignore only if the code cannot be reached, with the reason'
        rows.append({'kind': code, 'id': advisory.get('id') or '-', 'what': crate,
                     'title': advisory.get('title') or fields.get('message') or '', 'url': advisory.get('url') or '', 'action': action})
    return rows


def run_cargo():
    command = [cargo_deny(), '--locked', '--manifest-path', str(ROOT / 'backend/Cargo.toml'), '--format', 'json',
               'check', '-D', 'yanked', 'advisories']
    out = subprocess.run(command, capture_output=True, text=True, cwd=ROOT / 'backend')
    diagnostics = []
    for line in (out.stderr + out.stdout).splitlines():
        try:
            diagnostics.append(json.loads(line))
        except ValueError:
            pass
    rows = cargo_findings(diagnostics)
    if out.returncode != 0 and not rows:
        raise SystemExit('check-advisories: cargo-deny failed without a finding:\n' + (out.stderr + out.stdout)[-2000:])
    if out.returncode == 0 and rows:
        raise SystemExit('check-advisories: cargo-deny passed but reported errors: its output format changed?')
    return rows


def npm_advisories(report):
    """{GHSA id: {package, severity, title, url, range}} from `npm audit --json`."""
    found = {}
    for entry in (report.get('vulnerabilities') or {}).values():
        for via in entry.get('via') or []:
            if isinstance(via, dict) and via.get('url'):
                key = via['url'].rstrip('/').rsplit('/', 1)[-1]
                found[key] = {'package': via.get('name') or entry.get('name'), 'severity': via.get('severity') or entry.get('severity'),
                              'title': via.get('title') or '', 'url': via['url'], 'range': via.get('range') or ''}
    return found


def npm_findings(everything, production, known):
    """(rows that fail, notes): an advisory must be known, and a dev-only one must stay out of production."""
    listed = {entry['id']: entry for entry in known}
    rows, notes = [], []
    for key, advisory in sorted(everything.items()):
        shipped = key in production
        entry = listed.get(key)
        if entry and not (shipped and entry.get('scope') == 'dev'):
            continue
        why = 'listed as dev-only but now in a production dependency' if entry else 'new'
        rows.append({'kind': f'npm {advisory["severity"]}' + (' (ships)' if shipped else ' (dev only)'), 'id': key,
                     'what': f'{advisory["package"]} {advisory["range"]}'.strip(), 'title': f'{advisory["title"]} ({why})',
                     'url': advisory['url'],
                     'action': '`npm audit fix` or update the dependency that brings it in (`npm explain ' + str(advisory['package'])
                               + '`); accept it in frontend/audit-known.json only with the reason'})
    for key in sorted(set(listed) - set(everything)):
        notes.append(f'`{key}` ({listed[key].get("package")}) is in frontend/audit-known.json but no longer reported: remove the entry.')
    return rows, notes


def run_npm():
    def audit(*extra):
        out = subprocess.run(['npm', 'audit', '--json', *extra], capture_output=True, text=True, cwd=ROOT / 'frontend')
        try:
            report = json.loads(out.stdout)
        except ValueError:
            raise SystemExit('check-advisories: npm audit gave no report:\n' + (out.stderr or out.stdout)[-2000:])
        if 'vulnerabilities' not in report:
            raise SystemExit('check-advisories: npm audit failed: ' + json.dumps(report)[:2000])
        return npm_advisories(report)
    known = json.loads((ROOT / 'frontend/audit-known.json').read_text())['known']
    return npm_findings(audit(), audit('--omit=dev'), known)


def markdown(cargo_rows, npm_rows, notes, skipped):
    lines = ['## Dependency advisories (strict)', '']
    rows = (cargo_rows or []) + (npm_rows or [])
    if rows:
        lines += [f'**{len(rows)} to look at.** This check does not block a push or a release; it is how new advisories are seen early.', '',
                  '| Kind | Advisory | Dependency | What | What to do |', '|---|---|---|---|---|']
        for row in rows:
            advisory = f'[{row["id"]}]({row["url"]})' if row['url'] else row['id']
            clean = lambda text: str(text).replace('|', '\\|').replace('\n', ' ')
            lines.append(f'| {clean(row["kind"])} | {advisory} | `{clean(row["what"])}` | {clean(row["title"])} | {clean(row["action"])} |')
    else:
        lines.append('Nothing new: no yanked crate, no unmaintained or vulnerable dependency outside the reasoned exceptions '
                     '(backend/deny.toml `ignore`, frontend/audit-known.json).')
    if notes:
        lines += ['', '### Tidy up', ''] + [f'- {note}' for note in notes]
    if skipped:
        lines += ['', 'Not checked in this run: ' + ', '.join(skipped) + '.']
    return '\n'.join(lines) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--summary', help='Markdown report file to append to (default: $GITHUB_STEP_SUMMARY, else stdout)')
    parser.add_argument('--skip-cargo', action='store_true')
    parser.add_argument('--skip-npm', action='store_true')
    args = parser.parse_args()
    cargo_rows = None if args.skip_cargo else run_cargo()
    npm_rows, notes = (None, []) if args.skip_npm else run_npm()
    skipped = [name for name, rows in (('backend (cargo-deny)', cargo_rows), ('frontend (npm audit)', npm_rows)) if rows is None]
    report = markdown(cargo_rows, npm_rows, notes, skipped)
    target = args.summary or os.environ.get('GITHUB_STEP_SUMMARY')
    if target:
        with open(target, 'a', encoding='utf-8') as out:
            out.write(report)
    print(report)
    rows = (cargo_rows or []) + (npm_rows or [])
    for row in rows:
        print(f'::error title=Dependency advisory ({row["kind"]})::{row["id"]} {row["what"]}: {row["title"]}')
    return 1 if rows else 0


if __name__ == '__main__':
    sys.exit(main())
