"""DEV-598: offline sealed views and one-use markers fail closed."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ucat_parity_preflight import LedgerEntry, Migration, Snapshot, manifest_digest
from ucat_parity_offline_seam import SeamError, burn_attempt, create_view, verify_view


def digest(data):
    return hashlib.sha256(data).hexdigest()


class OfflineSeamTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.old = Migration('20261215000558', 'scores', digest(b'base'))
        self.added = Migration('20261215000000', 'prepare', digest(b'new'))
        self.base = Snapshot('a' * 40, 'b' * 40, (self.old,))
        self.candidate = Snapshot('c' * 40, 'd' * 40, (self.added, self.old))
        self.args = dict(config=b'project_id = "scratch"', config_sha256=digest(b'project_id = "scratch"'),
                         base=self.base, candidate=self.candidate, base_commit='a' * 40, base_tree='b' * 40,
                         candidate_commit='c' * 40, candidate_tree='d' * 40,
                         base_manifest=manifest_digest(self.base), candidate_manifest=manifest_digest(self.candidate),
                         base_files={'20261215000558_scores.sql': b'base'},
                         candidate_files={'20261215000558_scores.sql': b'base',
                                          '20261215000000_prepare.sql': b'new'},
                         ledger=(LedgerEntry(self.old.version, self.old.name),))
        self.binding = {key: 'a' * 64 for key in ('base_manifest', 'candidate_manifest', 'view_digest', 'runtime_digest', 'binary_digest')}
        self.binding['operation'] = 'migration-up-local-include-all'
        self.forbidden = (self.root / 'base-runtime', self.root / 'candidate-view')

    def tearDown(self):
        for directory, dirs, files in os.walk(self.root):
            os.chmod(directory, 0o700)
            for name in files:
                path = Path(directory) / name
                if not path.is_symlink():
                    os.chmod(path, 0o600)
        self.temp.cleanup()

    def test_view_contains_private_copies_and_revalidates(self):
        seal = create_view(self.root, 'candidate', **self.args)
        verify_view(self.root, seal, self.candidate)
        file = self.root / 'candidate/supabase/migrations/20261215000000_prepare.sql'
        self.assertEqual(b'new', file.read_bytes())
        self.assertEqual(1, file.stat().st_nlink)
        self.assertEqual(0o400, file.stat().st_mode & 0o777)
        with self.assertRaises(FileExistsError):
            create_view(self.root, 'candidate', **self.args)

    def test_rejects_wrong_config_pin_and_ledger_before_creating_view(self):
        for changes in ({'config_sha256': 'f' * 64}, {'ledger': ()}, {'candidate_tree': 'f' * 40}):
            args = dict(self.args, **changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                create_view(self.root, 'candidate', **args)
            self.assertFalse((self.root / 'candidate').exists())

    def test_revalidation_rejects_changed_input_and_link(self):
        seal = create_view(self.root, 'candidate', **self.args)
        migrations = self.root / 'candidate/supabase/migrations'
        target = migrations / '20261215000000_prepare.sql'
        os.chmod(migrations, 0o700)
        target.unlink()
        target.symlink_to('20261215000558_scores.sql')
        os.chmod(migrations, 0o500)
        with self.assertRaises((SeamError, OSError)):
            verify_view(self.root, seal, self.candidate)

    def test_revalidation_rejects_hardlinked_input(self):
        seal = create_view(self.root, 'candidate', **self.args)
        migrations = self.root / 'candidate/supabase/migrations'
        target = migrations / '20261215000000_prepare.sql'
        os.link(target, self.root / 'extra-link')
        with self.assertRaises(SeamError):
            verify_view(self.root, seal, self.candidate)

    def test_revalidation_rejects_extra_or_changed_config(self):
        seal = create_view(self.root, 'candidate', **self.args)
        supabase = self.root / 'candidate/supabase'
        config = supabase / 'config.toml'
        os.chmod(config, 0o600)
        config.write_bytes(b'other config')
        os.chmod(config, 0o400)
        with self.assertRaises(SeamError):
            verify_view(self.root, seal, self.candidate)

    def test_attempt_is_spent_across_independent_processes(self):
        burn_attempt(self.root, 'run-1', binding=self.binding, forbidden_roots=self.forbidden)
        result = subprocess.run([sys.executable, '-c',
            'import sys; sys.path.insert(0, sys.argv[1]); from ucat_parity_offline_seam import burn_attempt; '
            'from pathlib import Path; import json; p=Path(sys.argv[2]); burn_attempt(p, "run-1", binding=json.loads(sys.argv[3]), forbidden_roots=(p/"base-runtime",p/"candidate-view"))',
            str(Path(__file__).resolve().parent), str(self.root), __import__('json').dumps(self.binding)],
            capture_output=True, text=True)
        self.assertNotEqual(0, result.returncode)
        self.assertIn('FileExistsError', result.stderr)

    def test_new_run_identity_cannot_reuse_same_runtime_in_same_store(self):
        burn_attempt(self.root, 'first-run', binding=self.binding, forbidden_roots=self.forbidden)
        other = dict(self.binding, candidate_manifest='f' * 64)
        with self.assertRaises(FileExistsError):
            burn_attempt(self.root, 'second-run', binding=other, forbidden_roots=self.forbidden)

    def test_competing_processes_get_only_one_marker(self):
        code = ('import sys,json; from pathlib import Path; sys.path.insert(0,sys.argv[1]); '
                'from ucat_parity_offline_seam import burn_attempt; p=Path(sys.argv[2]); '
                'burn_attempt(p,"race",binding=json.loads(sys.argv[3]), '
                'forbidden_roots=(p/"base-runtime",p/"candidate-view"))')
        args = [sys.executable, '-c', code, str(Path(__file__).resolve().parent),
                str(self.root), __import__('json').dumps(self.binding)]
        children = [subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) for _ in range(2)]
        self.assertEqual([0, 1], sorted(process.wait() for process in children))

    def test_interrupted_burn_remains_spent(self):
        with patch('ucat_parity_offline_seam.os.fsync', side_effect=OSError('synthetic sync failure')):
            with self.assertRaises(OSError):
                burn_attempt(self.root, 'interrupted', binding=self.binding, forbidden_roots=self.forbidden)
        with self.assertRaises(FileExistsError):
            burn_attempt(self.root, 'interrupted', binding=self.binding, forbidden_roots=self.forbidden)

    def test_existing_malformed_marker_and_symlink_block_replay(self):
        marker = self.root / (self.binding['runtime_digest'] + '.spent')
        marker.write_text('partial')
        with self.assertRaises(FileExistsError):
            burn_attempt(self.root, 'bad', binding=self.binding, forbidden_roots=self.forbidden)
        marker.unlink()
        marker.symlink_to('missing')
        with self.assertRaises(FileExistsError):
            burn_attempt(self.root, 'link', binding=self.binding, forbidden_roots=self.forbidden)

    def test_directory_sync_failure_does_not_allow_an_in_process_retry(self):
        import stat
        sync = os.fsync

        def fail_directory(fd):
            if stat.S_ISDIR(os.fstat(fd).st_mode):
                raise OSError('synthetic directory sync failure')
            sync(fd)

        with patch('ucat_parity_offline_seam.os.fsync', side_effect=fail_directory):
            with self.assertRaises(OSError):
                burn_attempt(self.root, 'directory-failure', binding=self.binding, forbidden_roots=self.forbidden)
        with self.assertRaises(FileExistsError):
            burn_attempt(self.root, 'directory-failure', binding=self.binding, forbidden_roots=self.forbidden)

    def test_process_crash_after_marker_creation_blocks_replay(self):
        code = ('import os,sys,json; from pathlib import Path; sys.path.insert(0,sys.argv[1]); '
                'import ucat_parity_offline_seam as s; p=Path(sys.argv[2]); '
                's.os.fsync=lambda fd: os._exit(73); '
                's.burn_attempt(p,"crashed",binding=json.loads(sys.argv[3]), '
                'forbidden_roots=(p/"base-runtime",p/"candidate-view"))')
        result = subprocess.run([sys.executable, '-c', code, str(Path(__file__).resolve().parent),
                                 str(self.root), __import__('json').dumps(self.binding)])
        self.assertEqual(73, result.returncode)
        with self.assertRaises(FileExistsError):
            burn_attempt(self.root, 'crashed', binding=self.binding, forbidden_roots=self.forbidden)

    def test_receipt_inside_disposable_root_is_rejected(self):
        inside = self.root / 'base-runtime'
        inside.mkdir(mode=0o700)
        with self.assertRaises(SeamError):
            burn_attempt(inside, 'inside', binding=self.binding, forbidden_roots=self.forbidden)
        self.assertFalse((inside / (self.binding['runtime_digest'] + '.spent')).exists())

    def test_symlinked_receipt_directory_is_rejected(self):
        alias = self.root / 'receipt-alias'
        alias.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(OSError):
            burn_attempt(alias, 'linked-dir', binding=self.binding, forbidden_roots=self.forbidden)
        self.assertFalse((self.root / (self.binding['runtime_digest'] + '.spent')).exists())

    def test_bad_binding_and_untrusted_parent_fail_closed(self):
        with self.assertRaises(SeamError):
            burn_attempt(self.root, 'invalid', binding={'operation': 'other'}, forbidden_roots=self.forbidden)
        self.assertFalse((self.root / (self.binding['runtime_digest'] + '.spent')).exists())
        os.chmod(self.root, 0o755)
        with self.assertRaises(SeamError):
            burn_attempt(self.root, 'unsafe', binding=self.binding, forbidden_roots=self.forbidden)
        os.chmod(self.root, 0o700)


if __name__ == '__main__':
    unittest.main()
