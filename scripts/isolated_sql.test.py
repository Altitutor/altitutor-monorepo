"""Live contract for the isolated owned database route (macOS Docker Desktop only)."""
import http.client
import json
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import quote
import uuid

from isolated_sql import DesktopEngine, LABEL

ROOT = Path(__file__).resolve().parents[1]

CONTRACT = '''
import selectors
import socket
import subprocess
from pathlib import Path

# Read the live namespace independently of Docker's container metadata.
active = [name for _, name in socket.if_nameindex()
          if int((Path('/sys/class/net') / name / 'flags').read_text(), 0) & 1]
assert active == ['lo'], active
assert not Path('/var/run/docker.sock').exists()
assert len(Path('/proc/net/route').read_text().splitlines()) == 1
assert all(line.split()[0] in {'00000000000000000000000000000000',
                               '00000000000000000000000000000001'}
           and line.split()[-1] == 'lo'
           for line in Path('/proc/net/ipv6_route').read_text().splitlines())
print('Container: only loopback is up; no usable external route or Docker socket', flush=True)

psql = ['psql', '-XAtqw', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose']
class_id = 'a2470000-0000-4000-8000-000000000001'

def query(sql, *, check=True):
    return subprocess.run(psql, input=sql, text=True, capture_output=True, check=check, timeout=5)

query(f"INSERT INTO public.classes VALUES ('{class_id}', 'Mathematical Methods', 4, '16:15', '17:45', 10, 'ACTIVE');")
assert query('SELECT inet_server_addr() IS NULL;').stdout.strip() == 't'
update = f"UPDATE public.classes SET status = 'INACTIVE' WHERE id = '{class_id}' RETURNING status;"
with subprocess.Popen(psql, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                      stderr=subprocess.PIPE, text=True) as first, selectors.DefaultSelector() as selector:
    try:
        first.stdin.write('BEGIN; ' + update + '\\n')
        first.stdin.flush()
        selector.register(first.stdout, selectors.EVENT_READ)
        assert selector.select(timeout=5) and first.stdout.readline().strip() == 'INACTIVE'
        assert query(f"SELECT status FROM public.classes WHERE id = '{class_id}';").stdout.strip() == 'ACTIVE'
        blocked = query("SET lock_timeout = '250ms'; " + update, check=False)
        assert blocked.returncode and '55P03' in blocked.stderr, blocked
        first.communicate('COMMIT;\\n', timeout=5)
        assert first.returncode == 0
    finally:
        if first.poll() is None:
            first.kill()
assert query(f"SELECT status FROM public.classes WHERE id = '{class_id}';").stdout.strip() == 'INACTIVE'
print('Database: an independent Unix-socket connection saw committed state and obeyed the row lock', flush=True)
'''


class UnixHTTP(http.client.HTTPConnection):
    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX)
        self.sock.settimeout(5)
        self.sock.connect(str(Path.home() / '.docker/run/docker.sock'))


class IsolatedSQLTest(unittest.TestCase):
    def test_control_policy_reaches_exact_docker_socket(self):
        with tempfile.TemporaryDirectory(prefix='iso-sql-') as workdir, \
                socket.socket() as tcp, socket.socket(socket.AF_UNIX) as unix:
            engine = DesktopEngine(Path(workdir))
            self.assertRegex(engine.output('version', '--format', '{{.Server.Os}}'), '^linux$')
            unix.bind(str(Path(workdir) / 'decoy.sock'))
            tcp.bind(('127.0.0.1', 0))
            for listener in [tcp, unix]:
                listener.listen()
                check = ('import ast, socket, sys; '
                         's = socket.socket(int(sys.argv[1])); s.settimeout(2); '
                         's.connect(ast.literal_eval(sys.argv[2]))')
                probe = [sys.executable, '-c', check, str(listener.family.value), repr(listener.getsockname())]
                subprocess.run(probe, check=True, timeout=5)
                denied = subprocess.run([*engine.command[:3], *probe], capture_output=True, timeout=5)
                self.assertIn(b'PermissionError', denied.stderr)
            print('Host: real Docker Engine answered; alternate Unix and loopback TCP listeners were denied')

    def test_contract_and_independent_cleanup(self):
        with tempfile.TemporaryDirectory(prefix='iso-sql-') as workdir:
            path = Path(workdir)
            shutil.copyfile(ROOT / 'supabase/migrations/20250426130921_initial_schema.sql', path / 'source.sql')
            (path / 'contract.py').write_text(CONTRACT)
            (path / 'run.sh').write_text('set -eu\npsql -Xwq -v ON_ERROR_STOP=1 -f source.sql\npython3 contract.py\n')
            token = uuid.uuid4().hex
            name = 'altitutor-isolated-sql-' + token
            result = subprocess.run([sys.executable, str(ROOT / 'scripts/isolated_sql.py'),
                                     '--run-token', token, str(path)],
                                    text=True, capture_output=True, timeout=120)
            matches = re.findall(r'^Owned container: ([a-f0-9]{64})$', result.stdout, re.M)
            self.assertEqual(len(matches), 1, result.stdout + result.stderr)
            connection = UnixHTTP('localhost')
            try:
                connection.request('GET', f'/containers/{matches[0]}/json')
                response = connection.getresponse()
                self.assertEqual(response.status, 404, response.read())
                filters = json.dumps({'label': [f'{LABEL}={name}']})
                for route in [f'/containers/json?all=1&filters={quote(filters)}',
                              f'/networks?filters={quote(filters)}']:
                    connection.request('GET', route)
                    response = connection.getresponse()
                    self.assertEqual(response.status, 200)
                    self.assertEqual(json.load(response), [])
                connection.request('GET', f'/volumes?filters={quote(filters)}')
                response = connection.getresponse()
                self.assertEqual(response.status, 200)
                self.assertFalse(json.load(response)['Volumes'])
            finally:
                connection.close()
            print(result.stdout.strip())
            print('Separate Engine reads: owned ID, project-labelled containers, networks and volumes absent')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('independent Unix-socket connection saw committed state', result.stdout)


if __name__ == '__main__':
    unittest.main(verbosity=2)
