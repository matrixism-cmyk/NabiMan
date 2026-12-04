#!/usr/bin/env python3
"""scripts/verify-ci-package.py against fixture packages (shell scripts stand in for the binaries)."""
import hashlib, importlib.util, io, json, pathlib, platform, shutil, tarfile, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('verify_ci_package', ROOT / 'scripts/verify-ci-package.py')
ci = importlib.util.module_from_spec(spec); spec.loader.exec_module(ci)

ARCH = platform.machine()
OTHER_ARCH = 'aarch64' if ARCH == 'x86_64' else 'x86_64'
COMMIT = '0123456789abcdef0123456789abcdef01234567'
VERSION = 'v' + ci.cargo_version()


def binary(name, version=VERSION, commit=COMMIT):
    return f'#!/bin/sh\n[ "$1" = --help ] && exit 0\necho "{name} {version[1:]} ({commit[:12]})"\n'.encode()


def artifact(directory, arch=ARCH, change=None):
    """Writes what the CI job uploads; `change(files)` may alter the package's files first."""
    files = {name: binary(name) for name in ci.BINARIES}
    files.update({inside: (ROOT / source).read_bytes() for inside, source in ci.FROM_REPOSITORY.items()})
    files.update({'packaging/' + p.relative_to(ROOT / 'packaging').as_posix(): p.read_bytes()
                  for p in (ROOT / 'packaging').rglob('*') if p.is_file()})
    files.update({'static/index.html': b'<html></html>', 'static/release-inventory.json': b'{"inventory":1}',
                  'static/release-bom.cdx.json': b'{"bom":1}', 'licenses.json': b'{"licenses":1}', 'NOTICE': b'notice',
                  'THIRD_PARTY_LICENSES.md': b'licences', 'VERSION': (VERSION + '\n').encode()})
    if change:
        change(files)
    manifest = {'schema_version': 1, 'kind': 'unsigned-package-file-manifest', 'files': {
        'nabiman/' + name: {'sha256': hashlib.sha256(data).hexdigest(), 'size': len(data), 'mode': 0o755} for name, data in files.items()}}
    files['release-manifest.json'] = (json.dumps(manifest, indent=2) + '\n').encode()
    name = f'nabiman-linux-{arch}.tar.gz'
    with tarfile.open(directory / name, 'w:gz') as package:
        for inside, data in files.items():
            member = tarfile.TarInfo('nabiman/' + inside); member.size = len(data)
            member.mode = 0o644 if inside == 'release-manifest.json' else 0o755
            package.addfile(member, io.BytesIO(data))
    digest = hashlib.sha256((directory / name).read_bytes()).hexdigest()
    (directory / (name + '.sha256')).write_text(f'{digest}  {name}\n')
    for suffix, inside in ci.SIDE_FILES.items():
        (directory / (name + suffix)).write_bytes(files[inside])
    shutil.copy(ROOT / 'scripts/verify-release.py', directory / 'verify-release.py')
    return name


def refused(why, arch=ARCH, change=None, after=None, commit=COMMIT, version=VERSION, **options):
    with tempfile.TemporaryDirectory() as tmp:
        directory = pathlib.Path(tmp) / 'artifact'; directory.mkdir()
        name = artifact(directory, arch, change)
        if after:
            after(directory, name)
        try:
            ci.check(directory, arch, commit, version, **options)
        except ci.Mismatch as error:
            assert why in str(error), (why, str(error))
            return
        raise AssertionError('accepted: ' + why)


def main():
    with tempfile.TemporaryDirectory() as tmp:
        directory = pathlib.Path(tmp) / 'artifact'; directory.mkdir(); artifact(directory)
        proof = ci.check(directory, ARCH, COMMIT, VERSION, require_run=True, extract_to=pathlib.Path(tmp) / 'out')
        assert proof['verified'] and proof['commit_checked'] == 'run' and proof['version'] == VERSION, proof
        assert (pathlib.Path(tmp) / 'out/nabiman/VERSION').read_text() == VERSION + '\n'
        # The other architecture cannot be run here: the commit is looked for in the files.
        other = pathlib.Path(tmp) / 'other'; other.mkdir(); artifact(other, OTHER_ARCH)
        assert ci.check(other, OTHER_ARCH, COMMIT, VERSION)['commit_checked'] == 'bytes'

    refused('--require-run', arch=OTHER_ARCH, require_run=True)
    refused('--version says', commit='f' * 40)
    refused('does not record commit', arch=OTHER_ARCH, commit='f' * 40)
    refused('this checkout is', version='v99.0.0')
    refused("the package says VERSION 'v0.0.1'", change=lambda files: files.update(VERSION=b'v0.0.1\n'))
    refused('--version says', change=lambda files: files.update({'nabiman-server': binary('nabiman-server', 'v0.0.1')}))
    refused('packaging/nabiman-update differs', change=lambda files: files.update({'packaging/nabiman-update': b'#!/bin/sh\n'}))
    refused('packaging/ holds other files', change=lambda files: files.update({'packaging/extra': b'x'}))
    refused('nabiman.service differs', change=lambda files: files.update({'nabiman.service': b'[Service]\n'}))
    refused('verify-release.py differs', change=lambda files: files.update({'verify-release.py': b'print(1)\n'}))
    refused('unexpected artifact contents', after=lambda d, n: (d / 'release-index.json').write_text('{}'))
    refused('unexpected artifact contents', after=lambda d, n: (d / (n + '.licenses.json')).unlink())
    refused('.sha256 does not match', after=lambda d, n: (d / (n + '.sha256')).write_text('0' * 64 + '  ' + n + '\n'))
    refused('.cdx.json differs', after=lambda d, n: (d / (n + '.cdx.json')).write_text('{}'))
    refused('verify-release.py beside the package differs', after=lambda d, n: (d / 'verify-release.py').write_text('print(1)\n'))
    refused('regular files only', after=lambda d, n: ((d / (n + '.cdx.json')).unlink(), (d / (n + '.cdx.json')).symlink_to(d / n)))


    def corrupt(directory, name):
        data = bytearray((directory / name).read_bytes()); data[len(data) // 2] ^= 0xff
        (directory / name).write_bytes(bytes(data))
        (directory / (name + '.sha256')).write_text(hashlib.sha256(bytes(data)).hexdigest() + '  ' + name + '\n')


    refused('verify-release.py refuses', after=corrupt)
    print('PASS: a CI package is accepted only when it is complete, consistent, of this version, built from this '
          'checkout and reports the asked commit.')


if __name__ == '__main__':
    main()
