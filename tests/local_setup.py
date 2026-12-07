"""Exercise first-run setup and a persisted Wuu workspace through the real daemon."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

from agent_workspace import DAEMON, ROOT, until


@contextmanager
def running(home):
    env = {**os.environ, 'PERSONAL_HOME': str(home)}
    endpoint = home / 'endpoint.json'
    endpoint.unlink(missing_ok=True)
    proc = subprocess.Popen([DAEMON], env=env)
    try:
        until(endpoint.exists, 'daemon endpoint', 5)

        def rpc(method, **args):
            result = subprocess.run([DAEMON, 'rpc', method, json.dumps(args)],
                                    env=env, capture_output=True, text=True, timeout=12)
            if result.returncode:
                raise ValueError(result.stderr)
            return json.loads(result.stdout)

        yield rpc
    finally:
        proc.terminate()
        proc.wait(5)


def rejected(rpc, method, **args):
    try:
        rpc(method, **args)
    except ValueError:
        return
    raise AssertionError(f'{method} unexpectedly succeeded')


def custom(settings):
    return {**settings, 'kernel': 'custom', 'acp_name': 'Local fixture',
            'acp_command': sys.executable, 'acp_args': [str(ROOT / 'tests/acp.py'), 'fixture']}


def test_setup():
    with tempfile.TemporaryDirectory() as folder:
        home = Path(folder)
        with running(home) as rpc:
            fresh = rpc('snapshot')
            aid = fresh['main_agent_id']
            assert fresh['setup'] == 'new'
            assert not fresh['settings']['kernel'] and not fresh['settings']['name']
            rejected(rpc, 'chat', id='too-soon', text='hello')
            cfg = custom(fresh['settings'])
            rejected(rpc, 'settings', **{**cfg, 'name': '提前命名'})
            rejected(rpc, 'connect_agent', **{**cfg, 'acp_command': str(home / 'missing')})
            marker = home / 'slow-probe-started'
            script = (f'import time, os, sys; from pathlib import Path; Path({str(marker)!r}).touch(); '
                      'time.sleep(2); os.execv(sys.executable, [sys.executable, *sys.argv[1:]])')
            slow = {**cfg, 'acp_args': ['-c', script, *cfg['acp_args']]}
            with ThreadPoolExecutor(max_workers=1) as pool:
                stalled = pool.submit(rejected, rpc, 'connect_agent', **slow)
                until(marker.exists, 'probe started', 5)
                assert rpc('snapshot')['setup'] == 'new'
                proof = rpc('connect_agent', **cfg)
                assert not stalled.done(), 'the probe blocked other RPCs'
                stalled.result(timeout=6)
            rejected(rpc, 'connect_agent', **{**cfg, 'acp_command': str(home / 'missing')})
            assert rpc('snapshot')['setup'] == 'new'
            complete = {**cfg, 'name': '小满', 'connection': proof}
            rejected(rpc, 'complete_setup', **{**complete, 'acp_args': []})
            rejected(rpc, 'complete_setup', **{**complete, 'name': '   '})
            rpc('complete_setup', **complete)
            rejected(rpc, 'complete_setup', **complete)
            assert rpc('snapshot')['setup'] == 'ready'
            second = rpc('agent_create', name='阿青', duty='帮忙核查', kernel='pi')['id']

        database = home / 'personal.sqlite'
        with sqlite3.connect(database) as db:
            state = json.loads(db.execute('SELECT body FROM agents_workspace').fetchone()[0])
            old = state['members'][aid]
            old['settings']['kernel'] = 'wuu'
            # A previous release left one message queued when it exited.
            message = {'id': 'queued-old', 'role': 'user', 'text': '核对旧事项',
                       'status': 'queued', 'at': '1780000000', 'reply_to': ''}
            old['messages'].append(message)
            old['queue'].append({'id': 'queued-old', 'assignment': None, 'status': 'queued',
                                 'text': message['text'], 'revision': 0})
            old['memories'].append({'id': 'memory-old', 'text': '蓝色', 'source': '蓝色'})
            old_session = old['session']
            db.execute('UPDATE agents_workspace SET body=?', [json.dumps(state)])

        # Closing and reopening the app without choosing an engine must remain safe.
        for _ in range(2):
            with running(home) as rpc:
                old = rpc('snapshot')
                assert old['setup'] == 'migration' and old['settings']['name'] == '小满'
                assert old['pi_session'] == old_session
                assert old['messages'][-1]['status'] == 'queued'
                assert old['memories'][0]['id'] == 'memory-old'
                assert rpc('snapshot', agentId=second)['setup'] == 'ready'
                assert not rpc('snapshot')['error']
                rejected(rpc, 'settings', **complete)

        with running(home) as rpc:
            cfg = custom(rpc('snapshot')['settings'])
            proof = rpc('connect_agent', **cfg)
            complete = {**cfg, 'connection': proof}
            rejected(rpc, 'complete_setup', **{**complete, 'name': '错误地改名'})
            rejected(rpc, 'complete_setup', **{**complete, 'agentId': second})
            rpc('complete_setup', **complete)

            def pending():
                state = rpc('snapshot')
                assert not state['error'], state['error']
                return next((a for a in state['approvals'] if a['status'] == 'pending'), None)

            approval = until(pending, 'resumed queued turn', 10)
            with sqlite3.connect(database) as db:
                member = json.loads(db.execute('SELECT body FROM agents_workspace').fetchone()[0])['members'][aid]
                turn, = member['queue']
                assert turn['id'] == 'queued-old' and turn['status'] == 'sending'
                assert '内核交接历史' in turn['text'] and '核对旧事项' in turn['text']
            rpc('approval', id=approval['id'], decision='decline')
            until(lambda: rpc('snapshot')['main_status'] == 'idle', 'queued turn completed', 10)

        with running(home) as rpc:
            view = rpc('snapshot')
            assert view['setup'] == 'ready' and view['selected_agent_id'] == aid
            assert view['settings']['name'] == '小满' and view['pi_session'] != old_session
            assert view['memories'][0]['id'] == 'memory-old'
            assert [m['id'] for m in view['messages']].count('reply:queued-old') == 1
            assert view['messages'][-1]['text'] == 'False:reject_once'


if __name__ == '__main__':
    test_setup()
    print('PASS first connection, pending legacy migration, preserved history and queued handoff after restart')
