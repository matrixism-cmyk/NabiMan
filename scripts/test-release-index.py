#!/usr/bin/env python3
"""scripts/release-index.py: the index a release publishes for the update screen."""
import hashlib, importlib.util, json, pathlib, subprocess, sys, tempfile, unittest
HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('release_index', HERE / 'release-index.py')
ri = importlib.util.module_from_spec(spec); spec.loader.exec_module(ri)
META = {'data_format': 1, 'min_upgrade_from': '1.0.0'}
CHANGELOG = '''# 변경 기록
## [Unreleased]
## [1.0.1] - 2026-12-02
### 수정
- 오래된 배포판에서 실행됩니다.
### English
- Runs on older distributions.
## [1.0.0] - 2026-12-01
첫 릴리스입니다.
'''
WHEN = '2026-12-02T09:00:00Z'


class Index(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.dir = pathlib.Path(self.tmp.name)
        for arch in ri.ARCHES:
            (self.dir / f'nabiman-linux-{arch}.tar.gz').write_bytes(arch.encode() * 10)

    def tearDown(self):
        self.tmp.cleanup()

    def test_shape_and_artifacts(self):
        index = ri.build('v1.0.1', self.dir, WHEN, META, CHANGELOG)
        self.assertEqual({k: index[k] for k in ('schema', 'version', 'channel', 'released_at', 'min_upgrade_from')},
                         {'schema': 1, 'version': 'v1.0.1', 'channel': 'stable', 'released_at': WHEN, 'min_upgrade_from': 'v1.0.0'})
        [core] = index['components']
        self.assertEqual((core['id'], core['version'], core['requires'], core['restart'], core['data_format']), ('core', 'v1.0.1', {}, 'service', 1))
        self.assertEqual(sorted(core['artifacts']), ['aarch64', 'x86_64'])
        x86 = core['artifacts']['x86_64']
        self.assertEqual(x86, {'file': 'nabiman-linux-x86_64.tar.gz', 'sha256': hashlib.sha256(b'x86_64' * 10).hexdigest(), 'size': 60})

    def test_notes_korean_then_english(self):
        core = ri.build('1.0.1', self.dir, WHEN, META, CHANGELOG)['components'][0]
        self.assertIn('오래된 배포판', core['notes_ko']); self.assertNotIn('English', core['notes_ko'])
        self.assertEqual(core['notes_en'], '- Runs on older distributions.')
        only_korean = ri.build('v1.0.0', self.dir, WHEN, META, CHANGELOG)['components'][0]
        self.assertEqual((only_korean['notes_ko'], only_korean['notes_en']), ('첫 릴리스입니다.', ''))

    def test_long_notes_are_cut_on_a_character(self):
        long = CHANGELOG.replace('첫 릴리스입니다.', '가' * 20000)
        notes = ri.build('v1.0.0', self.dir, WHEN, META, long)['components'][0]['notes_ko']
        self.assertLessEqual(len(notes.encode()), ri.MAX_NOTES + 8); self.assertTrue(notes.endswith('…'))

    def test_refusals(self):
        bad = [
            ('v1.0.2', WHEN, META, 'no section'),            # not in the changelog
            ('1.0', WHEN, META, 'not a release version'),
            ('v1.0.1-rc1', WHEN, META, 'not a release version'),
            ('v1.0.1', '2026-12-02 09:00', META, 'released_at'),
            ('v1.0.1', WHEN, {'data_format': 0, 'min_upgrade_from': '1.0.0'}, 'data_format'),
            ('v1.0.1', WHEN, {'data_format': 1, 'min_upgrade_from': '1.1.0'}, 'newer than'),
            ('v1.0.1', WHEN, {'data_format': 1}, 'not a release version'),
        ]
        for version, when, meta, why in bad:
            with self.subTest(why), self.assertRaisesRegex(ValueError, why):
                ri.build(version, self.dir, when, meta, CHANGELOG)

    def test_both_architectures_unless_allowed(self):
        (self.dir / 'nabiman-linux-aarch64.tar.gz').unlink()
        with self.assertRaisesRegex(ValueError, 'aarch64'):
            ri.build('v1.0.1', self.dir, WHEN, META, CHANGELOG)
        index = ri.build('v1.0.1', self.dir, WHEN, META, CHANGELOG, allow_missing_arch=True)
        self.assertEqual(list(index['components'][0]['artifacts']), ['x86_64'])

    def test_checksum_file_must_agree(self):
        (self.dir / 'nabiman-linux-x86_64.tar.gz.sha256').write_text('0' * 64 + '  nabiman-linux-x86_64.tar.gz\n')
        with self.assertRaisesRegex(ValueError, 'does not match'):
            ri.build('v1.0.1', self.dir, WHEN, META, CHANGELOG)

    def test_cli_with_the_repository_files(self):
        # The real changelog and release-meta.json give a valid index for the current version.
        version = json.loads((HERE.parent / 'frontend/package.json').read_text())['version']
        run = subprocess.run([sys.executable, str(HERE / 'release-index.py'), 'v' + version, '--release-dir', str(self.dir), '--released-at', WHEN],
                             capture_output=True, text=True)
        self.assertEqual(run.returncode, 0, run.stderr)
        index = json.loads((self.dir / 'release-index.json').read_text(encoding='utf-8'))
        self.assertEqual(index['version'], 'v' + version)
        self.assertTrue(index['components'][0]['notes_ko'])
        self.assertLess(len(json.dumps(index).encode()), 200 * 1024)


if __name__ == '__main__':
    unittest.main()
