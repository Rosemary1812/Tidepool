"""Run the real daemon against a subprocess speaking ACP v1 and Tidepool MCP."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import runpy
import shlex

from agent_workspace import DAEMON, ROOT, connect_assistant, until


def fixture():
    assert not os.environ.get('PERSONAL_ENGINE_TOKEN')
    mode = sys.argv[-1]
    for line in sys.stdin:
        rpc = json.loads(line)
        method, params = rpc.get('method'), rpc.get('params', {})
        def send(**data):
            print(json.dumps({'jsonrpc': '2.0', **data}), flush=True)
        if method == 'initialize':
            result = {'protocolVersion': 1, 'agentCapabilities': {'loadSession': mode != 'fresh'}, 'authMethods': []}
        elif method in ('session/new', 'session/load'):
            if method == 'session/load':
                assert params['sessionId'] == 'fixture-session'
                send(method='session/update', params={'sessionId': 'fixture-session', 'update': {
                    'sessionUpdate': 'agent_message_chunk', 'content': {'type': 'text', 'text': 'HISTORY_REPLAY'}}})
            if not params['mcpServers']:
                send(id=rpc['id'], result={'sessionId':'probe', 'models':{'availableModels':[{'modelId':'test','name':'Test'}], 'currentModelId':'test'}})
                continue
            bridge, = params['mcpServers']
            req = json.dumps({'jsonrpc':'2.0','id':0,'method':'tools/call','params':{'name':'agent_list','arguments':{}}})
            out = subprocess.check_output([bridge['command'], *bridge['args']], input=req+'\n', text=True)
            assert '小满' in json.loads(out)['result']['content'][0]['text']
            result = {'sessionId':'fixture-session','modes':{'availableModes':[{'id':value,'name':value} for value in ('ask','manual','default','auto','smart','yolo','approve','smart_approve','bypass','off','on','tidepool-supervised','bypass_permissions')], 'currentModeId':'ask'}, 'models':{'availableModels':[{'modelId':'test','name':'Test'}], 'currentModelId':'test'}}
            loaded = method == 'session/load'
        elif method == 'session/set_mode':
            assert params['modeId'] in ('ask','manual','default','auto','smart','yolo','approve','smart_approve','bypass','off','on','tidepool-supervised','bypass_permissions')
            result = {}
        elif method == 'session/set_model':
            assert params['modelId'] == 'test'
            result = {}
        elif method == 'session/prompt':
            assert params['sessionId'] == 'fixture-session'
            prompt_id = rpc['id']
            if params['prompt'][-1]['text'] == 'history check':
                assert not loaded and 'False:reject_once' in params['prompt'][0]['text']
            if mode == 'disconnect':
                return
            send(id=100, method='session/request_permission', params={
                'sessionId':'fixture-session','toolCall':{'toolCallId':'test','title':'Read fixture'},
                'options':[{'kind':k,'optionId':k,'name':k} for k in ('allow_always','allow_once','reject_once')]})
            continue
        elif method == 'session/cancel':
            send(id=prompt_id,result={'stopReason':'cancelled'})
            continue
        elif method is None and rpc['id'] == 100:
            choice = rpc['result']['outcome']['optionId']
            send(method='session/update', params={'sessionId':'fixture-session','update':{
                'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':f'{loaded}:{choice}'}}})
            send(id=prompt_id, result={'stopReason':'end_turn'})
            continue
        else:
            raise AssertionError(method)
        send(id=rpc['id'], result=result)


def test():
    with tempfile.TemporaryDirectory() as tmp:
        home = Path(tmp)
        env = dict(os.environ, PERSONAL_HOME=tmp)
        def rpc(method, **args):
            return json.loads(subprocess.check_output([DAEMON,'rpc',method,json.dumps(args)],env=env))
        def start():
            proc = subprocess.Popen([DAEMON], env=env)
            until(lambda: (home/'endpoint.json').exists(), 'startup', 10)
            return proc
        presets = runpy.run_path(str(ROOT/'engines/acp.py'))['PRESETS']
        for kernel, (binary, *flags) in presets.items():
            path = home / binary
            path.write_text('#!/bin/sh\nexec ' + shlex.join([sys.executable, str(Path(__file__).resolve()), 'fixture', kernel]) + ' "$@"\n')
            path.chmod(0o700)
        env['PATH'] = tmp + os.pathsep + env['PATH']
        proc = start()
        try:
            settings = {**rpc('snapshot')['settings'], 'name':'小满'}
            cfg = dict(settings, kernel='custom', acp_name='Test', acp_command=sys.executable,
                       acp_args=[str(Path(__file__).resolve()), 'fixture'], acp_model='test')
            connect_assistant(rpc, cfg, '小满')
            if sys.argv[1:2] == ['--ui']:
                rpc('settings', **{**cfg, 'kernel':'codex', 'acp_name':''})
                cli = os.environ.get('NSH_BIN', '/Users/lulingxi/Coding/ContactSheet/toolchain/nsh/target/debug/nsh')
                subprocess.run([cli, 'test', 'app/Acp.test.tsx', *sys.argv[2:]], cwd=ROOT, env=env, check=True)
                assert rpc('snapshot')['settings']['acp_name'] == '协议测试'
                return
            for index, decision in enumerate(['decline','accept']):
                rpc('chat', id=str(index), text='permission check')
                def permission():
                    snap = rpc('snapshot')
                    if snap['error']:
                        raise RuntimeError(snap['error'])
                    return next((a for a in snap['approvals'] if a['status']=='pending'), None)
                approval = until(permission, 'permission request', 12)
                rpc('approval', id=approval['id'], decision=decision)
                expected = ['False:reject_once','True:allow_once'][index]
                until(lambda: any(m['text']==expected for m in rpc('snapshot')['messages']), expected, 12)
                until(lambda: rpc('snapshot')['main_status']=='idle','idle',10)
                if index == 0:
                    rpc('daemon_exit')
                    proc.wait(timeout=10)
                    (home/'endpoint.json').unlink(missing_ok=True)
                    proc = start()
            for kernel in presets:
                rpc('settings', **{**settings, 'kernel':kernel})
                for mode in ('ask', 'auto', 'full'):
                    rpc('set_permission', mode=mode)
                    rpc('chat', id=kernel+'-'+mode, text='preset check')
                    if kernel == 'amp' and mode != 'full':
                        until(lambda: '受限权限' in rpc('snapshot')['error'], 'Amp restricted mode blocked', 12)
                        continue
                    if mode != 'full':
                        approval = until(permission, kernel + ' permission', 12)
                        rpc('approval', id=approval['id'], decision='decline')
                    restored = mode != 'ask' and kernel != 'dsh'
                    expected = f'{restored}:' + (
                        'allow_once' if mode == 'full' else 'reject_once')
                    until(lambda: rpc('snapshot')['messages'][-1]['text'] == expected,
                          kernel + ' ' + mode + ' result', 12)
                    until(lambda: rpc('snapshot')['main_status']=='idle', kernel + ' settled', 10)
            rpc('set_permission', mode='ask')
            fresh = {**cfg, 'acp_args':[*cfg['acp_args'],'fresh']}
            rpc('settings', **fresh)
            for index, prompt in enumerate(('initial', 'history check', 'please cancel')):
                rpc('chat', id='fresh-'+str(index), text=prompt)
                approval = until(permission, 'fresh session permission', 10)
                if index == 2:
                    rpc('main_stop')
                else:
                    rpc('approval', id=approval['id'], decision='decline')
                until(lambda: rpc('snapshot')['main_status']=='idle', 'fresh session settled', 10)
            rpc('settings', **{**cfg,'acp_command':str(home/'missing')})
            rpc('chat', id='missing', text='check missing command')
            until(lambda: '找不到' in rpc('snapshot')['error'], 'missing executable', 10)
            rpc('settings', **{**cfg,'acp_args':[*cfg['acp_args'],'disconnect']})
            rpc('chat', id='lost', text='unknown outcome')
            until(lambda: '中断' in rpc('snapshot')['error'], 'lost connection', 10)
        finally:
            proc.terminate()
            proc.wait(timeout=10)
    print(f'PASS {len(presets)} builtin launches and custom ACP; MCP, model, permissions, cancellation, load, history fallback, missing executable and lost connection')


if __name__ == '__main__':
    if sys.argv[1:2] == ['fixture']:
        if len(sys.argv) > 2 and sys.argv[2] not in ('fresh', 'disconnect'):
            presets = runpy.run_path(str(ROOT/'engines/acp.py'))['PRESETS']
            flags = sys.argv[3:]
            if sys.argv[2] == 'grok' and flags[:1] == ['--permission-mode']:
                assert flags[1] in ('default', 'auto', 'bypassPermissions')
                flags = flags[2:]
            assert flags == presets[sys.argv[2]][1:]
        fixture()
    else:
        test()
