#!/usr/bin/env python3
"""scripts/sign-release.sh on fixture packages, with a key made and thrown away here:
the same script signs a real release in .github/workflows/release.yml.
Needs minisign; without it the test says so and passes (CI installs it)."""
import importlib.util, pathlib, shutil, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
if not shutil.which('minisign'):
    print('SKIP: minisign is not installed')
    sys.exit(0)
spec = importlib.util.spec_from_file_location('fixtures', ROOT / 'scripts/test-verify-ci-package.py')
fixtures = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixtures)
TAG = fixtures.VERSION


def run(*command, ok=True, **options):
    out = subprocess.run([str(c) for c in command], capture_output=True, text=True, **options)
    assert (out.returncode == 0) == ok, (command, out.returncode, out.stdout[-800:], out.stderr[-800:])
    return out


with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp); release = tmp / 'release'; release.mkdir()
    for arch in ('x86_64', 'aarch64'):
        fixtures.artifact(release, arch)
    run(sys.executable, ROOT / 'scripts/release-index.py', TAG, '--release-dir', release, '--released-at', '2026-12-04T00:00:00Z')
    key, public = tmp / 'throwaway.key', tmp / 'throwaway.pub'
    run('minisign', '-G', '-W', '-p', public, '-s', key)
    out = run('bash', ROOT / 'scripts/sign-release.sh', release, TAG, key, public)
    assert f'Signed and verified 15 files of {TAG}' in out.stdout, out.stdout
    unsigned = [p.name for p in release.iterdir() if p.suffix != '.minisig' and not (release / (p.name + '.minisig')).is_file()]
    assert not unsigned and len(list(release.glob('*.minisig'))) == 15, unsigned
    assert (release / 'install.sh').read_bytes() == (ROOT / 'install.sh').read_bytes()
    comment = (release / 'release-index.json.minisig').read_text().splitlines()[2]
    assert comment == f'trusted comment: nabiman version:{TAG} file:release-index.json', comment
    # The verifier customers use accepts the result with this key, and no other key does.
    proof = run(sys.executable, ROOT / 'scripts/verify-release.py', release / 'nabiman-linux-x86_64.tar.gz',
                '--public-key-file', public, '--require-signature')
    assert f'"signed_version": "{TAG}"' in proof.stdout, proof.stdout
    run(sys.executable, ROOT / 'scripts/verify-release.py', release / 'nabiman-linux-x86_64.tar.gz',
        '--public-key-file', ROOT / 'docs/release/nabiman-release.pub', '--require-signature', ok=False)
    # A missing file, a wrong checksum or a bad tag stops before anything is signed.
    for name, damage in [('missing package', lambda d: (d / 'nabiman-linux-aarch64.tar.gz').unlink()),
                         ('missing index', lambda d: (d / 'release-index.json').unlink()),
                         ('wrong checksum', lambda d: (d / 'nabiman-linux-x86_64.tar.gz.sha256').write_text('0' * 64 + '  nabiman-linux-x86_64.tar.gz\n'))]:
        broken = tmp / name.replace(' ', '-'); shutil.copytree(release, broken)
        for signature in broken.glob('*.minisig'):
            signature.unlink()
        damage(broken)
        run('bash', ROOT / 'scripts/sign-release.sh', broken, TAG, key, public, ok=False)
        assert not list(broken.glob('*.minisig')), name
    run('bash', ROOT / 'scripts/sign-release.sh', release, 'latest', key, public, ok=False)
print('PASS: sign-release.sh signs all 15 release files for the tag, verifies each with the public key, and refuses an incomplete release.')
