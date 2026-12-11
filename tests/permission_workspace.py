"""Exercise Tidepool's workspace tools using the actual turn token and HTTP server."""
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile
import urllib.request
import uuid

from agent_workspace import until
from local_setup import custom, running

PI = """#!/usr/bin/env python3
import json, os, pathlib, sys
for line in sys.stdin:
    msg = json.loads(line)
    if msg["type"] == "get_state":
        print(json.dumps({"type":"response","id":"state","success":True}), flush=True)
    if msg["type"] == "prompt":
        pathlib.Path("token").write_text(os.environ["PERSONAL_ENGINE_TOKEN"])
    if msg["type"] == "abort":
        print(json.dumps({"type":"agent_settled","aborted":True}), flush=True)
"""


def run():
    with tempfile.TemporaryDirectory() as tmp:
        home = Path(tmp)
        pi = home / 'pi'
        pi.write_text(PI)
        pi.chmod(0o700)
        with running(home) as rpc, ThreadPoolExecutor() as pool:
            settings = custom(rpc('snapshot')['settings'])
            proof = rpc('connect_agent', **settings)
            rpc('complete_setup', **{**settings, 'name': '测试', 'connection': proof})
            rpc('settings', **{**settings, 'name': '测试', 'kernel': 'pi',
                               'workspace': tmp, 'pi_path': str(pi)})
            endpoint = json.loads((home / 'endpoint.json').read_text())

            def engine(method, **args):
                request = urllib.request.Request('http://' + endpoint['address'] + '/rpc',
                    data=json.dumps(dict(method=method, args=args)).encode(),
                    headers={'Authorization': 'Bearer ' + (home / 'token').read_text()})
                with urllib.request.urlopen(request, timeout=10) as response:
                    return json.load(response)

            def begin(mode):
                (home / 'token').unlink(missing_ok=True)
                rpc('set_permission', mode=mode)
                rpc('chat', id=str(uuid.uuid4()), text='test')
                until((home / 'token').exists, mode, 8)

            def pending():
                return next((item for item in rpc('snapshot')['approvals']
                             if item['status'] == 'pending'), None)

            begin('ask')
            assert 'error' in engine('set_permission', mode='full')
            document = engine('memory_read')['result']
            memory_file = home / 'agents' / rpc('snapshot')['main_agent_id'] / 'MEMORY.md'
            original = memory_file.read_bytes()
            proposed = document['content'] + '\n- approved fact'
            def request_write():
                return pool.submit(engine, 'memory_update', revision=document['revision'], content=proposed)
            for decision in ('decline', 'accept'):
                write = request_write()
                approval = until(pending, 'memory approval', 4)
                assert approval['method'] == 'workspace/memory_update'
                assert memory_file.read_bytes() == original
                rpc('approval', id=approval['id'], decision=decision)
                reply = write.result()
                if decision == 'decline':
                    assert 'error' in reply
                    assert memory_file.read_bytes() == original
                    assert engine('memory_read')['result'] == document
                else:
                    assert 'result' in reply
                    assert memory_file.read_text() == proposed
                    assert engine('memory_read')['result']['revision'] != document['revision']
            for decision, name in [('decline', 'Denied'), ('accept', 'Accepted')]:
                call = pool.submit(engine, 'agent_create', name=name, duty='fixture')
                approval = until(pending, 'workspace approval', 4)
                rpc('approval', id=approval['id'], decision=decision)
                assert ('result' in call.result()) == (decision == 'accept')
            call = pool.submit(engine, 'agent_create', name='Cancelled', duty='fixture')
            approval = until(pending, 'stop pending approval', 4)
            rpc('main_stop')
            assert 'error' in call.result()
            assert all(a['name'] not in ('Denied', 'Cancelled') for a in rpc('snapshot')['agents'])
            begin('auto')
            assert rpc('snapshot')['effective_permission_mode'] == 'ask'
            rpc('main_stop')
            until(lambda: rpc('snapshot')['main_status'] == 'idle', 'stopped', 5)
            begin('full')
            assert 'result' in engine('agent_create', name='Full', duty='fixture')
            worker = next(a['id'] for a in rpc('snapshot')['agents'] if a['name'] == 'Full')
            rpc('set_permission', agentId=worker, mode='full')
            rpc('main_stop')
            until(lambda: rpc('snapshot')['main_status'] == 'idle', 'stopped', 5)
            # Dispatch from a supervised conversation to a fully authorized worker.
            # Admission must take the less permissive mode, even after a settings change.
            begin('ask')
            dispatched = pool.submit(engine, 'task_start', title='fixture', goal='fixture', target_id=worker)
            approval = until(pending, 'delegate approval', 4)
            rpc('approval', id=approval['id'], decision='accept')
            assert 'result' in dispatched.result()
            rpc('main_stop')
            until(lambda: rpc('snapshot', agentId=worker)['effective_permission_mode'] == 'ask',
                  'delegated permission ceiling', 8)
            rpc('main_stop', agentId=worker)
            rpc('set_permission', mode='full')
        with running(home) as rpc:
            assert rpc('memory_read')['content'] == proposed
            assert rpc('snapshot')['permission_mode'] == 'full'
            assert rpc('snapshot', agentId=worker)['permission_mode'] == 'full'
    print('PASS workspace approval, denial, cancellation, Pi fallback, delegated ceiling, full access and restart')


if __name__ == '__main__':
    run()
