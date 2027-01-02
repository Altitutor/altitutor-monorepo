"""Pure preflight for a future DEV-598 parity harness; never opens a database."""

from dataclasses import dataclass
import hashlib
import re
from threading import Lock
from typing import Mapping, Tuple


class PreflightError(ValueError):
    pass


@dataclass(frozen=True)
class Migration:
    version: str
    name: str
    sha256: str


@dataclass(frozen=True)
class Snapshot:
    commit: str
    tree: str
    migrations: Tuple[Migration, ...]


@dataclass(frozen=True)
class LedgerEntry:
    version: str
    name: str


def manifest_digest(snapshot: Snapshot) -> str:
    lines = [snapshot.commit, snapshot.tree]
    lines.extend(item.version + ':' + item.name + ':' + item.sha256 for item in snapshot.migrations)
    return hashlib.sha256(('\n'.join(lines) + '\n').encode('ascii')).hexdigest()


def _check_snapshot(snapshot: Snapshot, expected_commit: str, expected_tree: str,
                    expected_manifest: str, files: Mapping[str, bytes]) -> None:
    if (not re.fullmatch(r'[0-9a-f]{40}', expected_commit)
            or not re.fullmatch(r'[0-9a-f]{40}', expected_tree)
            or not re.fullmatch(r'[0-9a-f]{64}', expected_manifest)
            or snapshot.commit != expected_commit or snapshot.tree != expected_tree):
        raise PreflightError('Snapshot identity does not match its pins')
    names = set()
    versions = set()
    for migration in snapshot.migrations:
        if (not re.fullmatch(r'[0-9]{14}', migration.version)
                or not re.fullmatch(r'[a-z0-9_]+', migration.name)
                or not re.fullmatch(r'[0-9a-f]{64}', migration.sha256)):
            raise PreflightError('Malformed migration manifest')
        filename = migration.version + '_' + migration.name + '.sql'
        if filename in names or migration.version in versions:
            raise PreflightError('Duplicate migration identity')
        names.add(filename)
        versions.add(migration.version)
        content = files.get(filename)
        if not isinstance(content, bytes) or hashlib.sha256(content).hexdigest() != migration.sha256:
            raise PreflightError('Migration content does not match its manifest')
    if not names or set(files) != names:
        raise PreflightError('Migration files do not match the complete manifest')
    if tuple(sorted(snapshot.migrations, key=lambda item: item.version)) != snapshot.migrations:
        raise PreflightError('Migration manifest must be in version order')
    if manifest_digest(snapshot) != expected_manifest:
        raise PreflightError('Snapshot manifest does not match its pin')


class Transition:
    """Single-use within one process; this is not a durable execution lease."""

    def __init__(self, base: Snapshot, candidate: Snapshot, *, base_commit: str,
                 base_tree: str, candidate_commit: str, candidate_tree: str,
                 base_manifest: str, candidate_manifest: str,
                 base_files: Mapping[str, bytes], candidate_files: Mapping[str, bytes],
                 ledger: Tuple[LedgerEntry, ...]):
        _check_snapshot(base, base_commit, base_tree, base_manifest, base_files)
        _check_snapshot(candidate, candidate_commit, candidate_tree, candidate_manifest, candidate_files)
        candidate_by_version = {migration.version: migration for migration in candidate.migrations}
        if any(candidate_by_version.get(item.version) != item for item in base.migrations):
            raise PreflightError('Candidate changes a historical migration')
        expected = tuple(LedgerEntry(item.version, item.name) for item in base.migrations)
        if ledger != expected:
            raise PreflightError('Ledger does not exactly match the base manifest')
        base_versions = {item.version for item in base.migrations}
        self._pending = tuple(item for item in candidate.migrations if item.version not in base_versions)
        if not self._pending:
            raise PreflightError('Candidate contains no added migrations')
        self._consumed = False
        self._lock = Lock()

    def consume(self) -> Tuple[Migration, ...]:
        with self._lock:
            if self._consumed:
                raise PreflightError('Transition has already been consumed')
            self._consumed = True
            return self._pending
