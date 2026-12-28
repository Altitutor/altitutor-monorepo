"""Run via pnpm dev:isolated exec with UCAT_DIAG_ORIGIN set to the owned UCAT URL."""

import concurrent.futures
import json
import os
import subprocess
import time
import urllib.request
from urllib.parse import urlparse

origin = os.environ['UCAT_DIAG_ORIGIN']
api = os.environ['NEXT_PUBLIC_SUPABASE_URL']
db = os.environ['DATABASE_URL']
assert all(urlparse(value).hostname in ('127.0.0.1', 'localhost') for value in (origin, api, db))
assert os.environ['ALTITUTOR_WORKTREE_DEV_MANIFEST']
target = urlparse(db)
pg_env = {**os.environ, 'PGHOST': target.hostname, 'PGPORT': str(target.port),
          'PGUSER': target.username, 'PGPASSWORD': target.password,
          'PGDATABASE': target.path.lstrip('/')}


def request(url, method, data=None, **headers):
    if data is not None:
        headers['Content-Type'] = 'application/json'
    with urllib.request.urlopen(urllib.request.Request(
        url, method=method, headers=headers,
        data=None if data is None else json.dumps(data).encode(),
    ), timeout=15) as response:
        return json.load(response)


identity = request(api + '/auth/v1/token?grant_type=password', 'POST', {
    'email': 'alice.williams@student.test', 'password': 'test-password',
}, apikey=os.environ['NEXT_PUBLIC_SUPABASE_ANON_KEY'])
auth = {'Authorization': 'Bearer ' + identity['access_token']}
route = origin + '/api/ucat/interface-preferences'


def patch(prefs):
    return request(route, 'PATCH', {'preferences': prefs}, **auth)['preferences']


def sql(command):
    return subprocess.check_output(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1', '-c', command],
                                   env=pg_env, text=True).strip()


patch({'lagModeEnabled': False, 'examToolbarVisible': True})
block = subprocess.Popen(['psql', '-XqAt', '-v', 'ON_ERROR_STOP=1'],
                         env=pg_env, stdin=subprocess.PIPE,
                         stdout=subprocess.PIPE, text=True)
try:
    block.stdin.write("BEGIN; SELECT 1 FROM public.user_interface_preferences WHERE app_key = 'ucat-web' AND auth_user_id = '" + identity['user']['id'] + "' FOR UPDATE;\n")
    block.stdin.flush()
    assert block.stdout.readline().strip() == '1'
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        writes = [pool.submit(patch, item) for item in ({'lagModeEnabled': True}, {'examToolbarVisible': False})]
        try:
            attempts = 0
            for _ in range(60):
                attempts = int(sql("SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid() AND (query LIKE '%user_interface_preferences%' OR query LIKE '%merge_ucat_interface_preferences%')"))
                if attempts == 2:
                    break
                time.sleep(.15)
            assert attempts == 2, f'expected two blocked writes, saw {attempts}'
        finally:
            block.stdin.write('COMMIT;\n\\q\n')
            block.stdin.flush()
        results = [write.result() for write in writes]
finally:
    block.terminate()
    block.wait()

observed = request(route, 'GET', **auth)['preferences']
fields = ('lagModeEnabled', 'examToolbarVisible')
print(json.dumps({'blocked_writes': attempts, 'returned': [{key: row[key] for key in fields} for row in results], 'persisted': {key: observed[key] for key in fields}}))
assert observed['lagModeEnabled'] is True and observed['examToolbarVisible'] is False
