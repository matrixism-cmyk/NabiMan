#!/usr/bin/env python3
"""Write release-index.json: what a release contains, for the update screen.

    python3 scripts/release-index.py v1.0.1 --release-dir release \\
        --released-at 2026-12-02T09:00:00Z [--out release/release-index.json]

The release workflow runs this in the publish job, signs the result with
minisign like every other file (trusted comment `nabiman version:<tag>
file:release-index.json`) and attaches both to the release. A running
NabiMan fetches the index and its signature, checks the signature with the
key it was installed with, and only then reads it
(backend/src/system_update/).

    {"schema": 1, "version": "v1.0.1", "channel": "stable",
     "released_at": "2026-12-02T09:00:00Z", "min_upgrade_from": "v1.0.0",
     "components": [{"id": "core", "version": "v1.0.1", "requires": {},
       "artifacts": {"x86_64": {"file": "nabiman-linux-x86_64.tar.gz", "sha256": "...", "size": 1},
                     "aarch64": {...}},
       "restart": "service", "data_format": 1, "notes_ko": "...", "notes_en": "..."}]}

- `data_format` and `min_upgrade_from` come from packaging/release-meta.json
  (see docs/release/README.md for when to change them).
- `notes_ko` is the version's CHANGELOG.md section (scripts/release-notes.py).
  The changelog is written in Korean; text under a `### English` heading in
  that section, when there is one, becomes `notes_en`, otherwise `notes_en`
  is empty and the screen shows the Korean notes in every language.
- Both architectures are required unless --allow-missing-arch (a local build).
"""
import argparse, hashlib, importlib.util, json, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
ARCHES = ('x86_64', 'aarch64')
VERSION = re.compile(r'^v(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$')
TIME = re.compile(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$')
MAX_NOTES = 16 * 1024


def tag(version):
    """`1.0.0` or `v1.0.0` as a tag; anything else is an error."""
    version = version if version.startswith('v') else 'v' + version
    if not VERSION.match(version):
        raise ValueError(f'{version!r} is not a release version (vMAJOR.MINOR.PATCH)')
    return version


def split_notes(section):
    """(Korean, English): the part under `### English`, if any, is English."""
    lines = section.splitlines()
    at = next((i for i, line in enumerate(lines) if re.match(r'^#{2,4}\s+English\s*$', line)), None)
    if at is None:
        return section.strip(), ''
    return '\n'.join(lines[:at]).strip(), '\n'.join(lines[at + 1:]).strip()


def cut(text):
    data = text.encode()
    if len(data) <= MAX_NOTES:
        return text
    return data[:MAX_NOTES].decode('utf-8', 'ignore').rstrip() + '\n…'


def artifact(release_dir, arch):
    name = f'nabiman-linux-{arch}.tar.gz'
    path = release_dir / name
    if not path.is_file():
        return None
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            digest.update(block)
    listed = release_dir / (name + '.sha256')
    if listed.is_file() and listed.read_text().split()[0] != digest.hexdigest():
        raise ValueError(f'{name} does not match {listed.name}')
    return {'file': name, 'sha256': digest.hexdigest(), 'size': path.stat().st_size}


def build(version, release_dir, released_at, meta, changelog, allow_missing_arch=False):
    version = tag(version)
    if not TIME.match(released_at):
        raise ValueError(f'released_at must be UTC like 2026-12-02T09:00:00Z, not {released_at!r}')
    data_format = meta.get('data_format')
    if not isinstance(data_format, int) or isinstance(data_format, bool) or data_format < 1:
        raise ValueError('release-meta.json: data_format must be a positive number')
    lowest = tag(str(meta.get('min_upgrade_from', '')))
    number = lambda v: tuple(int(n) for n in v[1:].split('.'))
    if number(lowest) > number(version):
        raise ValueError(f'min_upgrade_from {lowest} is newer than {version}')
    spec = importlib.util.spec_from_file_location('release_notes', ROOT / 'scripts/release-notes.py')
    notes = importlib.util.module_from_spec(spec); spec.loader.exec_module(notes)
    section = notes.section(changelog, version)
    if not section:
        raise ValueError(f'CHANGELOG.md has no section for {version}')
    notes_ko, notes_en = split_notes(section)
    artifacts = {arch: found for arch in ARCHES if (found := artifact(release_dir, arch))}
    missing = [arch for arch in ARCHES if arch not in artifacts]
    if not artifacts or (missing and not allow_missing_arch):
        raise ValueError(f'no package for {", ".join(missing)} in {release_dir}')
    return {
        'schema': 1, 'version': version, 'channel': 'stable', 'released_at': released_at,
        'min_upgrade_from': lowest,
        'components': [{
            'id': 'core', 'version': version, 'requires': {}, 'artifacts': artifacts,
            'restart': 'service', 'data_format': data_format,
            'notes_ko': cut(notes_ko), 'notes_en': cut(notes_en),
        }],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('version', help='the tag, e.g. v1.0.1')
    parser.add_argument('--release-dir', required=True, type=pathlib.Path)
    parser.add_argument('--released-at', required=True, help='UTC, e.g. 2026-12-02T09:00:00Z (the tag commit time)')
    parser.add_argument('--out', type=pathlib.Path)
    parser.add_argument('--meta', type=pathlib.Path, default=ROOT / 'packaging/release-meta.json')
    parser.add_argument('--changelog', type=pathlib.Path, default=ROOT / 'CHANGELOG.md')
    parser.add_argument('--allow-missing-arch', action='store_true')
    args = parser.parse_args()
    try:
        index = build(args.version, args.release_dir, args.released_at, json.loads(args.meta.read_text()),
                      args.changelog.read_text(encoding='utf-8'), args.allow_missing_arch)
    except ValueError as error:
        sys.exit(f'release-index: {error}')
    out = args.out or args.release_dir / 'release-index.json'
    out.write_text(json.dumps(index, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'Wrote {out}: {index["version"]}, {", ".join(index["components"][0]["artifacts"])}')


if __name__ == '__main__':
    main()
