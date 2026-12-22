"""DEV-598: reject unsafe synthetic inputs before any parity transition."""
import hashlib
from dataclasses import replace
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ucat_parity_preflight import LedgerEntry, Migration, PreflightError, Snapshot, Transition, manifest_digest


def migration(version, name, content):
    return Migration(version, name, hashlib.sha256(content).hexdigest())


class ParityPreflightTests(unittest.TestCase):
    def setUp(self):
        self.old = migration('20261215000558', 'normalize_scores', b'base migration')
        self.late = migration('20261215002222', 'require_overlap', b'later base')
        self.early = migration('20261215000000', 'live_preparation', b'added older migration')
        self.forward = migration('20261215020400', 'reconcile_scores', b'added forward migration')
        self.base = Snapshot('a' * 40, 'b' * 40, (self.old, self.late))
        self.candidate = Snapshot('c' * 40, 'd' * 40, (self.early, self.old, self.late, self.forward))
        self.base_files = {'20261215000558_normalize_scores.sql': b'base migration',
                           '20261215002222_require_overlap.sql': b'later base'}
        self.candidate_files = dict(self.base_files, **{
            '20261215000000_live_preparation.sql': b'added older migration',
            '20261215020400_reconcile_scores.sql': b'added forward migration'})
        self.ledger = (LedgerEntry(self.old.version, self.old.name), LedgerEntry(self.late.version, self.late.name))

    def create(self, **overrides):
        args = dict(base=self.base, candidate=self.candidate, base_commit='a' * 40,
                    base_tree='b' * 40, candidate_commit='c' * 40, candidate_tree='d' * 40,
                    base_manifest=manifest_digest(self.base), candidate_manifest=manifest_digest(self.candidate),
                    base_files=self.base_files, candidate_files=self.candidate_files, ledger=self.ledger)
        args.update(overrides)
        return Transition(**args)

    def test_older_added_migration_is_pending_and_transition_is_single_use(self):
        transition = self.create()
        self.assertEqual((self.early, self.forward), transition.consume())
        with self.assertRaisesRegex(PreflightError, 'already been consumed'):
            transition.consume()

    def test_competing_consumers_cannot_both_take_transition(self):
        transition = self.create()

        def attempt():
            try:
                return transition.consume()
            except PreflightError:
                return None

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: attempt(), range(2)))
        self.assertEqual(1, sum(value == (self.early, self.forward) for value in results))
        self.assertEqual(1, results.count(None))

    def test_identity_and_manifest_pins_are_required(self):
        for field, value in [('base_commit', 'e' * 40), ('base_tree', 'e' * 40),
                             ('candidate_commit', 'e' * 40), ('candidate_tree', 'e' * 40),
                             ('base_manifest', 'e' * 64), ('candidate_manifest', 'e' * 64)]:
            with self.subTest(field=field), self.assertRaises(PreflightError):
                self.create(**{field: value})

    def test_manifest_bytes_and_complete_files_are_required(self):
        for files in [dict(self.base_files, **{'20261215000558_normalize_scores.sql': b'changed'}),
                      {'20261215000558_normalize_scores.sql': b'base migration'},
                      dict(self.base_files, **{'20260101000000_extra.sql': b'extra'})]:
            with self.subTest(files=files), self.assertRaises(PreflightError):
                self.create(base_files=files)

    def test_historical_edits_renames_and_deletions_are_rejected(self):
        changed = migration(self.old.version, self.old.name, b'changed')
        renamed = migration(self.old.version, 'renamed', b'base migration')
        for old in [changed, renamed, None]:
            entries = tuple(item for item in (self.early, old, self.late, self.forward) if item)
            candidate = replace(self.candidate, migrations=entries)
            files = {'20261215000000_live_preparation.sql': b'added older migration',
                     '20261215002222_require_overlap.sql': b'later base',
                     '20261215020400_reconcile_scores.sql': b'added forward migration'}
            if old:
                files[old.version + '_' + old.name + '.sql'] = b'changed' if old == changed else b'base migration'
            with self.subTest(old=old), self.assertRaisesRegex(PreflightError, 'historical'):
                self.create(candidate=candidate, candidate_manifest=manifest_digest(candidate), candidate_files=files)

    def test_wrong_incomplete_duplicate_extra_or_reordered_ledger_is_rejected(self):
        for ledger in [(), self.ledger[:1], self.ledger + (self.ledger[0],),
                       self.ledger + (LedgerEntry(self.early.version, self.early.name),),
                       tuple(reversed(self.ledger)),
                       (LedgerEntry(self.old.version, 'wrong_name'), self.ledger[1])]:
            with self.subTest(ledger=ledger), self.assertRaisesRegex(PreflightError, 'Ledger'):
                self.create(ledger=ledger)

    def test_duplicate_version_and_unsorted_manifest_are_rejected(self):
        for entries in [(self.early, self.old, self.old, self.late, self.forward),
                        (self.old, self.early, self.late, self.forward)]:
            candidate = replace(self.candidate, migrations=entries)
            with self.subTest(entries=entries), self.assertRaises(PreflightError):
                self.create(candidate=candidate, candidate_manifest=manifest_digest(candidate))


if __name__ == '__main__':
    unittest.main()
