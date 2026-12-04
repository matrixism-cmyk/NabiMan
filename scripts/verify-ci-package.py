#!/usr/bin/env python3
"""Check a package that CI built before it is released or deployed, without rebuilding it.

    scripts/verify-ci-package.py DIR --arch x86_64 --commit COMMIT --version v1.2.3
        [--require-run] [--extract-to NEW_DIR] [--source DIR]

DIR holds what the CI job `release-package` uploads (the artifact
package-<arch>-unsigned): nabiman-linux-<arch>.tar.gz with its .sha256, .cdx.json,
.manifest.json, .inventory.json, .licenses.json and verify-release.py.
The release workflow runs this on the downloaded artifact before signing it
(promotion), scripts/dev-fetch-ci-build.sh before unpacking it on the dev box.

Everything is compared with the source tree of the commit being released: this
checkout, or --source DIR (an export of that commit, when the checkout is at
another one or has local changes). Nothing from the artifact is trusted to
describe itself, and the verifier that runs is always this checkout's.
  1. exactly the expected files are there, and the checksum file matches the archive
  2. this checkout's scripts/verify-release.py accepts the archive (every file
     against the manifest); the artifact's copy of verify-release.py is the same file
  3. the files beside the archive (manifest, SBOM, inventory, licences) are the
     ones inside it
  4. VERSION is the asked version, and that is v<version of backend/Cargo.toml>
     (nabiman-update refuses a package whose VERSION is not the version it asked for)
  5. what the package copies from the repository (packaging/, nabiman.service,
     LICENSE, management-recovery.py, verify-release.py) is byte for byte this checkout
  6. the commit recorded in the binaries is the asked one: `nabiman-server --version`
     and `nabiman-privileged-helper --version` are run when the package is for this
     machine's architecture (always with --require-run); otherwise the commit id is
     looked for in the files
Prints a JSON summary; exits 1 with the reason on the first difference.
"""
import argparse, hashlib, importlib.util, json, pathlib, platform, re, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
SIDE_FILES = {'.cdx.json': 'static/release-bom.cdx.json', '.manifest.json': 'release-manifest.json',
              '.inventory.json': 'static/release-inventory.json', '.licenses.json': 'licenses.json'}
FROM_REPOSITORY = {'nabiman.service': 'nabiman.service', 'LICENSE': 'LICENSE',
                   'management-recovery.py': 'scripts/management-recovery.py', 'verify-release.py': 'scripts/verify-release.py'}
BINARIES = ('nabiman-server', 'nabiman-privileged-helper', 'nabiman-recovery')


class Mismatch(Exception):
    pass


def sha256(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            digest.update(block)
    return digest.hexdigest()


def same(a, b, what):
    if pathlib.Path(a).read_bytes() != pathlib.Path(b).read_bytes():
        raise Mismatch(f'{what} differs from this checkout or from the archive')


def cargo_version(root=ROOT):
    match = re.search(r'^version = "(.*)"$', (root / 'backend/Cargo.toml').read_text(), re.M)
    return match.group(1)


def check(directory, arch, commit, version, require_run=False, extract_to=None, root=ROOT):
    if not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise Mismatch('the commit must be a full commit id (40 hex digits)')
    name = f'nabiman-linux-{arch}.tar.gz'
    expected = {name, name + '.sha256', 'verify-release.py'} | {name + suffix for suffix in SIDE_FILES}
    found = {p.name for p in directory.iterdir()}
    if found != expected:
        raise Mismatch(f'unexpected artifact contents: missing {sorted(expected - found)}, extra {sorted(found - expected)}')
    if any(not (directory / n).is_file() or (directory / n).is_symlink() for n in expected):
        raise Mismatch('the artifact must hold regular files only')
    archive = directory / name
    listed = (directory / (name + '.sha256')).read_text().split()
    if len(listed) != 2 or listed[1].lstrip('*') != name or listed[0] != sha256(archive):
        raise Mismatch(f'{name}.sha256 does not match {name}')
    same(directory / 'verify-release.py', root / 'scripts/verify-release.py', 'verify-release.py beside the package')
    spec = importlib.util.spec_from_file_location('verify_release', ROOT / 'scripts/verify-release.py')
    verifier = importlib.util.module_from_spec(spec); spec.loader.exec_module(verifier)
    holder = None
    if extract_to is None:
        holder = tempfile.TemporaryDirectory(prefix='nabiman-ci-package-')
        extract_to = pathlib.Path(holder.name) / 'out'
    try:
        try:
            summary = verifier.verify(str(archive), str(extract_to))
        except Exception as error:  # a damaged archive fails in tarfile or zlib
            raise Mismatch(f'verify-release.py refuses {name}: {error}')
        package = pathlib.Path(extract_to) / 'nabiman'
        for suffix, inside in SIDE_FILES.items():
            same(directory / (name + suffix), package / inside, name + suffix)
        packaged = (package / 'VERSION').read_text()
        want = 'v' + cargo_version(root)
        if version != want:
            raise Mismatch(f'asked for {version}, but this checkout is {want} (backend/Cargo.toml)')
        if packaged != version + '\n':
            raise Mismatch(f'the package says VERSION {packaged.strip()!r}, not {version}')
        for inside, source in FROM_REPOSITORY.items():
            same(package / inside, root / source, inside)
        ours = {p.relative_to(root / 'packaging').as_posix(): p for p in (root / 'packaging').rglob('*') if p.is_file()}
        theirs = {p.relative_to(package / 'packaging').as_posix(): p for p in (package / 'packaging').rglob('*') if p.is_file()}
        if set(ours) != set(theirs):
            raise Mismatch(f'packaging/ holds other files than this checkout: {sorted(set(ours) ^ set(theirs))}')
        for relative in ours:
            same(theirs[relative], ours[relative], 'packaging/' + relative)
        short = commit[:12]
        native = platform.machine() == arch
        if require_run and not native:
            raise Mismatch(f'--require-run: this machine is {platform.machine()}, the package is {arch}')
        reported = {}
        if native:
            for binary in BINARIES[:2]:
                out = subprocess.run([str(package / binary), '--version'], env={'PATH': '/usr/bin:/bin'}, cwd=str(package),
                                     capture_output=True, text=True, timeout=30)
                line = out.stdout.strip()
                reported[binary] = line
                if out.returncode != 0 or line != f'{binary} {version[1:]} ({short})':
                    raise Mismatch(f'{binary} --version says {line!r}, expected "{binary} {version[1:]} ({short})"')
            help_run = subprocess.run([str(package / BINARIES[2]), '--help'], env={'PATH': '/usr/bin:/bin'}, cwd=str(package),
                                      capture_output=True, text=True, timeout=30)
            if help_run.returncode != 0:
                raise Mismatch('nabiman-recovery --help does not run')
        else:
            for binary in BINARIES[:2]:
                if short.encode() not in (package / binary).read_bytes():
                    raise Mismatch(f'{binary} does not record commit {short}')
        summary.update(archive=name, sha256=listed[0], version=version, commit=short, commit_checked='run' if native else 'bytes',
                       reported=reported)
        return summary
    finally:
        if holder:
            holder.cleanup()


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('directory', type=pathlib.Path)
    parser.add_argument('--arch', required=True, choices=('x86_64', 'aarch64'))
    parser.add_argument('--commit', required=True)
    parser.add_argument('--version', required=True, help='the release tag, e.g. v1.2.3')
    parser.add_argument('--require-run', action='store_true', help='fail unless the binaries can be run here to report their commit')
    parser.add_argument('--extract-to', type=pathlib.Path, help='keep the verified package here (a new directory)')
    parser.add_argument('--source', type=pathlib.Path, default=ROOT, help='the source tree of that commit (default: this checkout)')
    args = parser.parse_args()
    try:
        print(json.dumps(check(args.directory, args.arch, args.commit, args.version, args.require_run, args.extract_to, args.source.resolve())))
    except Mismatch as error:
        sys.exit(f'verify-ci-package: {error}')


if __name__ == '__main__':
    main()
