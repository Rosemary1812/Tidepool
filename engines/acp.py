"""ACP v1 stdio client for one Tidepool turn."""
import json
import os
from pathlib import Path
import shutil
import sys
import time


PRESETS = {
    'devin': ['devin', 'acp'],
    'cursor': ['cursor-agent', 'acp'],
    'opencode': ['opencode', 'acp'],
    'gemini': ['gemini', '--acp'],
    'copilot': ['copilot', '--acp'],
    'kimi': ['kimi', 'acp'],
    'qwen': ['qwen', '--acp'],
    'dsh': ['dsh', '--profile', 'acp'],
    'grok': ['grok', '--no-auto-update', 'agent', '--no-leader', 'stdio'],
    'goose': ['goose', 'acp'],
    'antigravity': ['agy', 'acp'],
    'kiro': ['kiro-cli', 'acp'],
    'amp': ['amp-acp'],
    'qoder': ['qoder', '--acp'],
}


def command(kernel):
    if kernel == 'custom':
        return [os.environ['PERSONAL_ACP_COMMAND'], *json.loads(os.environ['PERSONAL_ACP_ARGS'])]
    program, *args = PRESETS[kernel]
    override = os.environ.get('PERSONAL_' + kernel.upper())
    if not override and not shutil.which(program):
        if kernel == 'antigravity' and shutil.which('agy_acp_server'):
            return ['agy_acp_server']
        if kernel == 'kiro' and shutil.which('kiro'):
            return ['kiro', 'acp']
        if kernel == 'antigravity' and shutil.which('agy_acp_server.par'):
            return ['agy_acp_server.par']
    return [override or program, *args]


class AuthRequired(RuntimeError):
    """The agent rejected a request before starting the session."""


class AcpTurn:
    def __init__(self, adapter):
        self.adapter = adapter
        self.session = None
        self.tools = {}
        self.sequence = 0
        self.auth = []

    def send(self, **rpc):
        self.adapter.send(jsonrpc='2.0', **rpc)

    def permission(self, rid, params):
        tool = params['toolCall']
        detail = {**self.tools.get(tool['toolCallId'], {}), **tool}
        options = params['options']
        once = [o for o in options if o['kind'] == 'allow_once']
        reject = next((o for o in options if o['kind'] == 'reject_once'), None)
        def answer(allowed):
            selected = once[0] if allowed and len(once) == 1 else reject
            choice = selected['optionId'] if selected else None
            outcome = ({'outcome': 'selected', 'optionId': choice} if choice is not None
                       else {'outcome': 'cancelled'})
            self.send(id=rid, result={'outcome': outcome})
        if self.adapter.cancelled or len(once) != 1:
            answer(False)
        else:
            self.adapter.approval('ACP 工具授权', {**detail, 'option': once[0]['name']}, answer)

    def request(self, method, params):
        self.sequence += 1
        self.send(id=self.sequence, method=method, params=params)
        prompting = method == 'session/prompt'
        deadline = None if prompting else time.monotonic() + 60
        while True:
            rpc = self.adapter.receive(deadline)
            if rpc is None:
                if prompting:
                    self.send(method='session/cancel', params={'sessionId': self.session})
                    continue
                raise InterruptedError('已停止连接')
            rid, incoming = rpc.get('id'), rpc.get('method')
            data = rpc.get('params', {})
            if incoming == 'session/request_permission' and rid is not None and data.get('sessionId') == self.session and prompting:
                self.permission(rid, data)
            elif incoming and rid is not None:
                self.send(id=rid, error={'code': -32601, 'message': 'Unsupported client request'})
            elif incoming == 'session/update' and prompting and data.get('sessionId') == self.session:
                update = data['update']
                if update['sessionUpdate'] in ('tool_call', 'tool_call_update'):
                    self.tools.setdefault(update['toolCallId'], {}).update(update)
                    continue
                content = update.get('content') or {}
                if update['sessionUpdate'] == 'agent_message_chunk' and content.get('type') == 'text':
                    self.adapter.delta(content['text'])
            elif not incoming and rid == self.sequence:
                if 'error' in rpc:
                    err = rpc['error']
                    message = str(err.get('message', err))
                    if err.get('code') == -32000:
                        raise AuthRequired(message + '；请在终端登录 ' + self.adapter.binary + '。' + ' / '.join(self.auth))
                    raise RuntimeError(message)
                return rpc['result']

    def initialize(self):
        init = self.request('initialize', {'protocolVersion': 1, 'clientCapabilities': {},
                                          'clientInfo': {'name': 'tidepool', 'version': '1'}})
        if init.get('protocolVersion') != 1:
            raise ValueError('需要 ACP v1')
        self.auth = [a.get('name', a['id']) for a in init.get('authMethods', [])]
        return init

    def open_session(self, method, config, init):
        try:
            info = self.request(method, config)
        except AuthRequired:
            # Only retry session setup with an explicitly advertised cached login.
            auth = next((a['id'] for a in init.get('authMethods', []) if a['id'] == 'cached_token'), None)
            if not auth:
                raise
            self.request('authenticate', {'methodId': auth})
            info = self.request(method, config)
        return info

    def select_model(self, info, session, model):
        if model:
            option = next((o for o in info.get('configOptions', []) if o.get('category') == 'model' or o['id'] == 'model'), None)
            if option:
                self.request('session/set_config_option', {'sessionId': session, 'configId': option['id'], 'value': model})
            elif info.get('models'):
                self.request('session/set_model', {'sessionId': session, 'modelId': model})
            else:
                raise ValueError('此会话未提供模型选择，请清空模型 ID 使用 CLI 默认值')

    def run(self, message, system, address):
        adapter = self.adapter
        adapter.start(adapter.args)
        init = self.initialize()
        config = {'cwd': os.getcwd(), 'mcpServers': [{
            'name': 'tidepool', 'command': sys.executable, 'args': [
                str(Path(__file__).with_name('workspace_tools.py').resolve()), address], 'env': []}]}
        state = json.loads(adapter.state.read_text()) if adapter.state.exists() else {}
        session = state.get('session')
        capabilities = init.get('agentCapabilities', {})
        if session and capabilities.get('loadSession') is True:
            config['sessionId'] = session
            method = 'session/load'
        elif session and isinstance((capabilities.get('sessionCapabilities') or {}).get('resume'), dict):
            config['sessionId'] = session
            method = 'session/resume'
        else:
            method = 'session/new'
            if state:
                system += '\n原内核无法恢复会话。以下是近期已完成的对话，仅作为背景：\n' + state.get('history', '')
        info = self.open_session(method, config, init)
        if method == 'session/new':
            session = info['sessionId']
        self.session = session
        history = state.get('history', '')
        adapter.save(session, history=history)
        self.select_model(info, session, os.environ.get('PERSONAL_ACP_MODEL'))
        result = self.request('session/prompt', {'sessionId': session, 'prompt': [
            {'type': 'text', 'text': system}, {'type': 'text', 'text': message}]})
        reason = result.get('stopReason')
        if reason == 'cancelled':
            adapter.cancelled = True
        elif reason != 'end_turn':
            raise RuntimeError('ACP 回合未完成：' + str(reason))
        else:
            adapter.save(session, history=(history + '\n用户：' + message + '\n助手：' + adapter.text)[-16000:])
