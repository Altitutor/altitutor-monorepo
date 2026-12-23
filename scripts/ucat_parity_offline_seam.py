"""Offline parity inputs and attempt markers; this module cannot launch a migration."""

from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from typing import Mapping

from ucat_parity_preflight import Snapshot, Transition, manifest_digest


class SeamError(ValueError):
    pass


@dataclass(frozen=True)
class SealedView:
    name: str
    config_sha256: str
    manifest_sha256: str


def _directory(path: Path) -> int:
    fd = os.open(str(path), os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    info = os.fstat(fd)
    if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o700:
        os.close(fd)
        raise SeamError('Directory must be private and owned by this user')
    return fd


def _component(value: str) -> None:
    if not re.fullmatch(r'[a-z0-9][a-z0-9_-]{0,63}', value):
        raise SeamError('Invalid private input or run identity')


def _write_file(parent: int, name: str, contents: bytes) -> None:
    fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, 'wb', closefd=False) as stream:
            stream.write(contents)
            stream.flush()
        os.fchmod(fd, 0o400)
        os.fsync(fd)
    finally:
        os.close(fd)


def create_view(parent: Path, name: str, *, config: bytes, config_sha256: str,
                base: Snapshot, candidate: Snapshot, base_commit: str, base_tree: str,
                candidate_commit: str, candidate_tree: str, base_manifest: str,
                candidate_manifest: str, base_files: Mapping[str, bytes],
                candidate_files: Mapping[str, bytes], ledger: tuple) -> SealedView:
    """Copy validated bytes to a fresh read-only view; caller supplies trusted pins."""
    _component(name)
    if (not isinstance(config, bytes) or not re.fullmatch(r'[0-9a-f]{64}', config_sha256)
            or hashlib.sha256(config).hexdigest() != config_sha256):
        raise SeamError('Prepared configuration does not match its pin')
    base_files = dict(base_files)
    candidate_files = dict(candidate_files)
    Transition(base, candidate, base_commit=base_commit, base_tree=base_tree,
               candidate_commit=candidate_commit, candidate_tree=candidate_tree,
               base_manifest=base_manifest, candidate_manifest=candidate_manifest,
               base_files=base_files, candidate_files=candidate_files, ledger=ledger)
    root = _directory(parent)
    try:
        os.mkdir(name, 0o700, dir_fd=root)
        view = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=root)
        try:
            os.mkdir('supabase', 0o700, dir_fd=view)
            supabase = os.open('supabase', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=view)
            try:
                _write_file(supabase, 'config.toml', config)
                os.mkdir('migrations', 0o700, dir_fd=supabase)
                migrations = os.open('migrations', os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=supabase)
                try:
                    for filename, data in sorted(candidate_files.items()):
                        _write_file(migrations, filename, data)
                    os.fchmod(migrations, 0o500)
                    os.fsync(migrations)
                finally:
                    os.close(migrations)
                os.fchmod(supabase, 0o500)
                os.fsync(supabase)
            finally:
                os.close(supabase)
            os.fchmod(view, 0o500)
            os.fsync(view)
        finally:
            os.close(view)
        os.fsync(root)
    finally:
        os.close(root)
    return SealedView(name, config_sha256, candidate_manifest)


def verify_view(parent: Path, seal: SealedView, candidate: Snapshot) -> None:
    """Re-read the copied inputs; read-only permissions are not OS immutability."""
    _component(seal.name)
    if manifest_digest(candidate) != seal.manifest_sha256:
        raise SeamError('Candidate manifest changed')
    root = _directory(parent)
    opened = []
    try:
        def child_dir(parent_fd: int, name: str) -> int:
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent_fd)
            opened.append(fd)
            info = os.fstat(fd)
            if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o500:
                raise SeamError('Input directory is not sealed')
            return fd

        def read_file(parent_fd: int, name: str) -> bytes:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW, dir_fd=parent_fd)
            try:
                info = os.fstat(fd)
                if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                        or stat.S_IMODE(info.st_mode) != 0o400 or info.st_nlink != 1):
                    raise SeamError('Input file is not a sealed private copy')
                with os.fdopen(fd, 'rb', closefd=False) as stream:
                    return stream.read()
            finally:
                os.close(fd)

        view = child_dir(root, seal.name)
        if set(os.listdir(view)) != {'supabase'}:
            raise SeamError('Unexpected view contents')
        supabase = child_dir(view, 'supabase')
        if set(os.listdir(supabase)) != {'config.toml', 'migrations'}:
            raise SeamError('Unexpected configuration inputs')
        if hashlib.sha256(read_file(supabase, 'config.toml')).hexdigest() != seal.config_sha256:
            raise SeamError('Sealed configuration changed')
        migrations = child_dir(supabase, 'migrations')
        expected = {item.version + '_' + item.name + '.sql': item.sha256 for item in candidate.migrations}
        if set(os.listdir(migrations)) != set(expected):
            raise SeamError('Sealed migration inventory changed')
        for filename, digest in expected.items():
            if hashlib.sha256(read_file(migrations, filename)).hexdigest() != digest:
                raise SeamError('Sealed migration content changed')
    finally:
        for fd in reversed(opened):
            os.close(fd)
        os.close(root)


def burn_attempt(parent: Path, run_id: str, *, binding: Mapping[str, str],
                 forbidden_roots: tuple) -> None:
    """Create one durable spent marker; no return value authorizes execution."""
    _component(run_id)
    if len(forbidden_roots) != 2:
        raise SeamError('Both disposable roots are required')
    resolved_parent = parent.resolve(strict=True)
    roots = tuple(Path(root).resolve() for root in forbidden_roots)
    if len(set(roots)) != 2 or any(resolved_parent == root or root in resolved_parent.parents for root in roots):
        raise SeamError('Attempt marker must be outside both disposable roots')
    required = {'base_manifest', 'candidate_manifest', 'view_digest', 'runtime_digest', 'binary_digest', 'operation'}
    if set(binding) != required or binding['operation'] != 'migration-up-local-include-all':
        raise SeamError('Incomplete or unexpected attempt binding')
    if any(not re.fullmatch(r'[0-9a-f]{64}', binding[key]) for key in required - {'operation'}):
        raise SeamError('Attempt bindings must be SHA-256 digests')
    payload = (json.dumps({'run_id': run_id, 'state': 'spent', 'binding': dict(binding)},
                          sort_keys=True, separators=(',', ':')) + '\n').encode('ascii')
    root = _directory(parent)
    try:
        fd = os.open(binding['runtime_digest'] + '.spent', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                     0o600, dir_fd=root)
        try:
            with os.fdopen(fd, 'wb', closefd=False) as stream:
                stream.write(payload)
                stream.flush()
            os.fsync(fd)
        finally:
            os.close(fd)
        os.fsync(root)
    finally:
        os.close(root)
