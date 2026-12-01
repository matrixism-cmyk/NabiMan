#!/usr/bin/env python3
"""Print the CHANGELOG.md section of one version: the release notes of its tag.

    python3 scripts/release-notes.py v1.0.0 [--changelog CHANGELOG.md]

The section is the text under `## [1.0.0] - 2026-12-01` (also accepted:
`## 1.0.0`, `## v1.0.0`) up to the next `## ` heading. A version with no
section, or an empty one, is an error: the release workflow runs this before
it builds anything, so a tag without release notes fails early.
"""
import argparse, pathlib, re, sys


def section(text, version):
    version = version.removeprefix('v')
    head = re.compile(r'^##\s+\[?v?' + re.escape(version) + r'\]?(\s|$)')
    lines = text.splitlines()
    start = next((i for i, line in enumerate(lines) if head.match(line)), None)
    if start is None:
        return None
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith('## ')), len(lines))
    return '\n'.join(lines[start + 1:end]).strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('version', help='the tag or version, e.g. v1.0.0')
    parser.add_argument('--changelog', default=str(pathlib.Path(__file__).resolve().parents[1] / 'CHANGELOG.md'))
    args = parser.parse_args()
    notes = section(pathlib.Path(args.changelog).read_text(encoding='utf-8'), args.version)
    if not notes:
        sys.exit(f'CHANGELOG.md has no (or an empty) section for {args.version}: move Unreleased under "## [{args.version.removeprefix("v")}] - <date>" before tagging')
    print(notes)


if __name__ == '__main__':
    main()
