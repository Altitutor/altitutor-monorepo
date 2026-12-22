"""Verify an owned Supabase API target before a test sends HTTP."""
import argparse
import json
import os
from pathlib import Path
import subprocess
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


def verify_consumer(workdir, *, development):
    # The runner launches the command as its own session and drains that process
    # group before releasing the database. A sibling process cannot join it.
    group = os.getpgrp()
    if os.getsid(0) != group:
        raise db.Blocked('Test process is outside a tracked database consumer session')
    parent = int(subprocess.check_output(['ps', '-p', str(group), '-o', 'ppid='], text=True).strip())
    if development:
        receipts = (workdir / 'consumers').glob('*.json')
    else:
        receipts = [workdir / 'test-consumer.json']
    for path in receipts:
        try:
            receipt = json.loads(path.read_text())
        except FileNotFoundError:
            continue
        if receipt['pid'] != parent or not db.same_process(parent, receipt['identity']):
            continue
        if development:
            child = receipt.get('child')
            if not child or child['pid'] != group or child['identity'] != dev.group_identity(group):
                continue
        return
    raise db.Blocked('Test process is outside a tracked database consumer session')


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
    if dev_manifest:
        session = dev.load_session(dev.control_directory(repository), repository)
        if (Path(session['runtime']) != workdir or session['phase'] != 'ready'
                or not dev.same_process(session['pid'], session['identity'])):
            raise db.Blocked('Owned development session is not ready')
    verify_consumer(workdir, development=bool(dev_manifest))


def main(label='Browser test', *, permit_hosted_ci_flag=True):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('target')
    if permit_hosted_ci_flag:
        parser.add_argument('--allow-hosted-ci', action='store_true')
    args = parser.parse_args()
    try:
        verify(Path(__file__).resolve().parent.parent, args.target,
               allow_hosted_ci=getattr(args, 'allow_hosted_ci', False))
    except (db.Blocked, OSError, ValueError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(label + ' blocked: ' + str(error))


if __name__ == '__main__':
    main()
