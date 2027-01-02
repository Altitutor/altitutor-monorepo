#!/usr/bin/env python3
"""Run an explicit SQL contract bundle in a fresh, networkless Supabase Postgres."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid

IMAGE = 'public.ecr.aws/supabase/postgres:15.8.1.085'
LABEL = 'com.altitutor.isolated-sql'
DATA = '/tmp/altitutor-sql'
PG_SOCKET = '/var/run/postgresql'


class Blocked(RuntimeError):
    pass


class DesktopEngine:
    def __init__(self, config):
        socket = Path.home().resolve() / '.docker/run/docker.sock'
        docker = shutil.which('docker')
        if sys.platform != 'darwin' or not docker or not Path('/usr/bin/sandbox-exec').is_file():
            raise Blocked('This route requires macOS sandbox-exec and local Docker Desktop')
        info = socket.lstat()
        if socket.resolve() != socket or not stat.S_ISSOCK(info.st_mode) or info.st_uid != os.getuid():
            raise Blocked('Expected the user-owned Docker Desktop socket, not a link or proxy endpoint')
        self.socket = socket
        self.identity = (info.st_dev, info.st_ino)
        policy = ('(version 1)(allow default)(deny network*)'
                  '(allow network-outbound (remote unix-socket (path-literal '
                  + json.dumps(str(socket)) + ')))')
        # Keep host context, proxy, credential helper and client configuration out of this route.
        self.command = ['/usr/bin/sandbox-exec', '-p', policy, docker,
                        '--config', str(config), '--host', 'unix://' + str(socket)]
        self.environment = {'HOME': str(config), 'PATH': os.defpath, 'LC_ALL': 'C'}
        if self.output('info', '--format', '{{.OperatingSystem}}') != 'Docker Desktop':
            raise Blocked('The selected Unix socket did not identify a Docker Desktop Engine')

    def run(self, *args, capture=False, timeout=30, source=None):
        info = self.socket.lstat()
        if (info.st_dev, info.st_ino) != self.identity:
            raise Blocked('The pinned Docker socket changed during this operation')
        return subprocess.run([*self.command, *args], env=self.environment,
                              stdin=source or subprocess.DEVNULL,
                              stdout=subprocess.PIPE if capture else None,
                              check=True, timeout=timeout)

    def output(self, *args):
        return self.run(*args, capture=True).stdout.decode().strip()

    def image(self):
        payload = json.loads(self.output('image', 'inspect', IMAGE))
        if len(payload) != 1 or not re.fullmatch(r'sha256:[a-f0-9]{64}', payload[0].get('Id', '')):
            raise Blocked('Expected one immutable, locally cached Supabase Postgres image')
        record = payload[0]
        if record.get('Os') != 'linux' or record['Config'].get('Volumes'):
            raise Blocked('The cached image must be Linux and must not declare automatic volumes')
        return record['Id']

    def null_network(self):
        records = json.loads(self.output('network', 'inspect', 'none'))
        if (len(records) != 1 or records[0].get('Name') != 'none'
                or records[0].get('Driver') != 'null' or records[0].get('Scope') != 'local'
                or not re.fullmatch(r'[a-f0-9]{64}', records[0].get('Id', ''))):
            raise Blocked('The Engine did not identify its built-in local null network')
        return records[0]['Id']

    def owned(self, name, identifier, image):
        records = json.loads(self.output('container', 'inspect', identifier))
        if len(records) != 1:
            raise Blocked('Cannot prove a single owned container for this run')
        record = records[0]
        if (record.get('Id') != identifier or record.get('Name') != '/' + name
                or record.get('Image') != image or record['Config']['Labels'].get(LABEL) != name):
            raise Blocked('Owned container identity changed; refusing to use or remove it')
        return record


def verify_isolation(record, phase, network):
    host = record['HostConfig']
    if (record['State']['Status'] != phase or host['NetworkMode'] != 'none'
            or host['LogConfig']['Type'] != 'none' or host['Privileged'] or host['PublishAllPorts']
            or host['IpcMode'] != 'private' or host['CgroupnsMode'] != 'private'
            or set(host['CapDrop'] or []) != {'CAP_NET_RAW'}
            or set(host['SecurityOpt'] or []) != {'no-new-privileges'}
            or any(host.get(key) for key in ('Binds', 'Devices', 'DeviceRequests', 'CapAdd',
                                            'PortBindings', 'ExtraHosts', 'Dns', 'DnsSearch',
                                            'DnsOptions', 'PidMode', 'UTSMode', 'VolumesFrom',
                                            'DeviceCgroupRules', 'Links', 'Tmpfs'))
            or record['Mounts']):
        raise Blocked('Container does not have the required networkless, unmounted configuration')
    if phase == 'running':
        endpoints = record['NetworkSettings']['Networks']
        if (set(endpoints) != {'none'} or endpoints['none'].get('NetworkID') != network
                or any(endpoints['none'].get(key) for key in (
                    'IPAddress', 'GlobalIPv6Address', 'Gateway', 'IPv6Gateway'))):
            raise Blocked('Running container has an unexpected network attachment or address')


def archive_bundle(root, target):
    if not root.is_dir() or not (root / 'run.sh').is_file():
        raise Blocked('Provide a directory with run.sh and only the SQL fixtures or harness files it needs')
    with tarfile.open(target, 'w') as archive:
        for path in sorted(root.rglob('*')):
            mode = path.lstat().st_mode
            if not (stat.S_ISREG(mode) or stat.S_ISDIR(mode)):
                raise Blocked('Contract bundles must not include links or special files')
            archive.add(path, arcname=path.relative_to(root), recursive=False)
    with target.open('rb') as data:
        checksum = hashlib.sha256()
        for block in iter(lambda: data.read(1024 * 1024), b''):
            checksum.update(block)
    return checksum.hexdigest()


def wait_for_postgres(engine, identifier):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        try:
            # The image briefly runs a different postmaster while it initializes its SQL files.
            if engine.output('exec', '-u', 'postgres', identifier, 'sh', '-c',
                             'if [ "$(head -n 1 "$PGDATA/postmaster.pid" 2>/dev/null)" = 1 ]; then '
                             'psql -XAtw -h ' + PG_SOCKET + ' -d postgres -c '
                             '\'SELECT inet_server_addr() IS NULL AND current_setting($$listen_addresses$$) = $$$$\'; fi') == 't':
                return
        except subprocess.CalledProcessError:
            if engine.output('container', 'inspect', '--format', '{{.State.Status}}', identifier) != 'running':
                raise Blocked('The owned database stopped during initialization') from None
        time.sleep(0.25)
    raise Blocked('The final owned postmaster did not become ready on its Unix socket')


def run_bundle(engine, bundle, token):
    name = 'altitutor-isolated-sql-' + token
    image = engine.image()
    network = engine.null_network()
    if engine.output('container', 'ls', '-aq', '--filter', f'name=^/{name}$'):
        raise Blocked('Refusing to adopt an existing container')
    print(f'Creating {name} from {image}', flush=True)
    identifier = engine.output('container', 'create', '--pull=never', '--network=none',
                               '--ipc=private', '--cgroupns=private', '--cap-drop=NET_RAW',
                               '--security-opt=no-new-privileges', '--log-driver=none',
                               '--no-healthcheck', '--name', name, '--label', f'{LABEL}={name}',
                               '--env', 'POSTGRES_PASSWORD=disposable-local-only', image,
                               'postgres', '-D', '/etc/postgresql', '-c', 'listen_addresses=')
    if not re.fullmatch(r'[a-f0-9]{64}', identifier):
        raise Blocked('No exact container ID was returned; cleanup is not verified')
    print(f'Owned container: {identifier}', flush=True)
    try:
        verify_isolation(engine.owned(name, identifier, image), 'created', network)
        engine.run('container', 'start', identifier, capture=True)
        verify_isolation(engine.owned(name, identifier, image), 'running', network)
        wait_for_postgres(engine, identifier)
        with bundle.open('rb') as archive:
            engine.run('exec', '-i', '-u', 'postgres', identifier, 'sh', '-ec',
                       'umask 077; mkdir "$1"; tar -xf - -C "$1"', 'unpack', DATA, source=archive)
        verify_isolation(engine.owned(name, identifier, image), 'running', network)
        engine.run('exec', '-u', 'postgres', '-w', DATA, '-e', f'PGHOST={PG_SOCKET}',
                   '-e', 'PGUSER=postgres', '-e', 'PGDATABASE=postgres', identifier,
                   'sh', 'run.sh', timeout=600)
    finally:
        engine.owned(name, identifier, image)
        engine.run('container', 'rm', '--force', identifier, capture=True)
        if (engine.output('container', 'ls', '-aq', '--filter', f'id={identifier}')
                or engine.output('container', 'ls', '-aq', '--filter', f'label={LABEL}={name}')):
            raise Blocked('Owned container still exists after removal')
        print(f'Owned container absent: {identifier}', flush=True)


def interrupted(_signal, _frame):
    raise Blocked('Isolated SQL run interrupted')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bundle', type=Path)
    parser.add_argument('--run-token', default=uuid.uuid4().hex,
                        help='Optional fresh 32-character lowercase hexadecimal identity for external readback')
    args = parser.parse_args()
    if not re.fullmatch(r'[a-f0-9]{32}', args.run_token):
        parser.error('--run-token requires 32 lowercase hex digits')
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    with tempfile.TemporaryDirectory(prefix='altitutor-isolated-sql-') as workdir:
        root = Path(workdir)
        bundle = root / 'bundle.tar'
        print('SQL bundle SHA-256: ' + archive_bundle(args.bundle.resolve(), bundle), flush=True)
        run_bundle(DesktopEngine(root), bundle, args.run_token)


if __name__ == '__main__':
    try:
        main()
    except (Blocked, OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        sys.exit(f'Isolated SQL blocked: {error}')
