#!/usr/bin/env python3
"""CI skips commits that only change documentation (the `paths` lists of
.github/workflows/ci.yml). That is safe only while every file under docs/ that a
build or a test reads is re-included there. This check fails when

- the push and pull_request lists differ, or do not have the expected shape
  (everything, minus docs/** and the READMEs, plus the re-included documents);
- backend code compiles in or reads a docs/ file (include_str!, include_bytes!,
  or a path built from CARGO_MANIFEST_DIR) that no re-include pattern matches;
- a script reads a docs/ file (a path joined to ROOT) that no pattern matches;
- the Dockerfile copies a docs/ file that no pattern matches;
- CHANGELOG.md, which the release notes and the release index are made from,
  would be skipped.
"""
import fnmatch, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
EXCLUDED = ['!docs/**', '!README.md', '!frontend/README.md']


def path_lists(text):
    """The `paths:` lists of the workflow, in order (a small reader for this one file)."""
    lists, current = [], None
    for line in text.splitlines():
        if re.match(r'^\s+paths:\s*$', line):
            current = []; lists.append(current); continue
        if current is not None:
            item = re.match(r"^\s+-\s+'([^']+)'", line)
            if item:
                current.append(item.group(1))
            elif line.strip() and not line.strip().startswith('#'):
                current = None
    return lists


def runs_ci(path, patterns):
    """GitHub's rule: the last matching pattern decides; `!` excludes."""
    decided = False
    for pattern in patterns:
        negative = pattern.startswith('!')
        glob = pattern[1:] if negative else pattern
        if glob == '**' or fnmatch.fnmatchcase(path, glob.replace('/**', '/*')) or path == glob:
            decided = not negative
    return decided


def documents_read_by_code():
    found = {}
    def add(path, where):
        found.setdefault(path, where)
    rust = re.compile(r'include_(?:str|bytes)!\(\s*"((?:\.\./)+docs/[^"]+)"|CARGO_MANIFEST_DIR"\)\s*,\s*"/\.\./(docs/[^"]+)"')
    for source in list((ROOT / 'backend/src').rglob('*.rs')) + [ROOT / 'backend/build.rs']:
        text = source.read_text(encoding='utf-8')
        for match in rust.finditer(text):
            raw = match.group(1) or match.group(2)
            path = raw[raw.index('docs/'):]
            if path.endswith('/'):
                # A folder constant: the files are named where it is used.
                for name in re.findall(r'read\("([^"]+)"\)', text):
                    add(path + name, source)
            else:
                add(path, source)
    script = re.compile(r"""ROOT\s*/\s*['"](docs/[^'"]+)['"]""")
    for source in list((ROOT / 'scripts').glob('*.py')) + list((ROOT / 'frontend/scripts').glob('*.js')):
        for match in script.finditer(source.read_text(encoding='utf-8')):
            add(match.group(1), source)
    for match in re.finditer(r'^COPY\s+(docs/\S+)', (ROOT / 'Dockerfile').read_text(), re.M):
        add(match.group(1), ROOT / 'Dockerfile')
    return found


def main():
    lists = path_lists((ROOT / '.github/workflows/ci.yml').read_text())
    problems = []
    if len(lists) != 2 or lists[0] != lists[1]:
        problems.append('ci.yml must have two identical `paths` lists (push and pull_request)')
    patterns = lists[0] if lists else []
    if patterns[:1 + len(EXCLUDED)] != ['**'] + EXCLUDED:
        problems.append(f'the list must start with ** then {EXCLUDED}: a wider exclusion needs a review of what CI checks')
    if any(p.startswith('!') for p in patterns[1 + len(EXCLUDED):]):
        problems.append('exclusions must come before the re-included documents')
    documents = documents_read_by_code()
    for path, where in sorted(documents.items()):
        if not (ROOT / path).exists():
            problems.append(f'{where.relative_to(ROOT)} reads {path}, which does not exist')
        elif not runs_ci(path, patterns):
            problems.append(f'{where.relative_to(ROOT)} reads {path}: add it to both `paths` lists in .github/workflows/ci.yml')
    for path in ['CHANGELOG.md', 'packaging/nabiman-update', 'LICENSE', 'backend/src/main.rs', '.github/workflows/ci.yml',
                 'frontend/src/components/terminal/fonts/README.md']:
        if not runs_ci(path, patterns):
            problems.append(f'a change to {path} must run CI')
    for path in ['docs/release/README.md', 'README.md', 'docs/commercialization/hosting-model.md']:
        if runs_ci(path, patterns):
            problems.append(f'{path} is documentation only and should not run CI (or this check needs updating)')
    if problems:
        sys.exit('check-ci-paths:\n  ' + '\n  '.join(problems))
    print(f'PASS: CI runs for the {len(documents)} documents that code reads ({", ".join(sorted(documents))}) and skips the rest of docs/.')


if __name__ == '__main__':
    main()
