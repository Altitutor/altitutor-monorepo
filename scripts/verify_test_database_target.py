"""Verify an owned Supabase API target before a test sends HTTP."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import sys
from urllib.parse import urlparse

import owned_database as db
import worktree_dev as dev


def verify_api_port(workdir, target):
    _, _, _, api_port = db.configuration(workdir)
    url = urlparse(target)
    if (url.scheme != 'http' or url.hostname not in {'localhost', '127.0.0.1'}
            or str(url.port) != api_port or url.username or url.password
            or url.path not in {'', '/'} or url.query or url.fragment):
        raise db.Blocked('Test target does not match the owned loopback API')


def verify(repository, target, *, allow_hosted_ci=False):
    dev_manifest = os.environ.get('ALTITUTOR_WORKTREE_DEV_MANIFEST')
    manifest = dev_manifest or os.environ.get('ALTITUTOR_TEST_DB_MANIFEST')
    if not manifest and allow_hosted_ci and db.ci_owned(repository):
        _, project, _, _ = db.configuration(repository)
        verify_api_port(repository, target)
        db.container(repository, project, ci=True)
        return

    workdir, project = db.owned_manifest(manifest, repository)
    verify_api_port(workdir, target)
    if db.container(workdir, project) != tuple(json.loads((workdir / 'containers.json').read_text())):
        raise db.Blocked('Owned test containers changed')
    lock = workdir / 'lifecycle.lock'
    if dev_manifest:
        session = dev.load_session(dev.control_directory(repository), repository)
        if (Path(session['runtime']) != workdir or session['phase'] != 'ready'
                or not dev.same_process(session['pid'], session['identity'])):
            raise db.Blocked('Owned development session is not ready')
        lock = workdir / 'executions.lock'
    # Playwright and Jest workers may close inherited descriptors. Their parent
    # runner must hold the verified runtime's corresponding execution lease.
    with lock.open('r+') as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        raise db.Blocked('Tests must run inside the owned execution lease')


def main(label='Browser test', *, permit_hosted_ci_flag=True):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target')
    if permit_hosted_ci_flag:
        parser.add_argument('--allow-hosted-ci', action='store_true')
    args = parser.parse_args()
    try:
        verify(Path(__file__).resolve().parent.parent, args.target,
               allow_hosted_ci=getattr(args, 'allow_hosted_ci', False))
    except (db.Blocked, OSError, ValueError, KeyError) as error:
        sys.exit(label + ' blocked: ' + str(error))


if __name__ == '__main__':
    main()
