"""Permissions must be negotiated before a prompt, including after restoring a session."""
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'engines'))
from acp import AcpTurn


class Negotiation(unittest.TestCase):
    def turn(self, kernel, mode):
        adapter = SimpleNamespace(kernel=kernel, permission_mode=mode, report_permission=Mock())
        turn = AcpTurn(adapter)
        turn.request = Mock()
        return turn

    def test_auto_uses_copilot_permission_option_and_verifies_acknowledgment(self):
        turn = self.turn('copilot', 'auto')
        config = {'id': 'allow_all', 'category': 'permissions',
                  'options': [{'value': 'off'}, {'value': 'auto'}, {'value': 'on'}]}
        turn.request.return_value = {'configOptions': [dict(config, currentValue='off')]}
        with self.assertRaisesRegex(ValueError, '未确认'):
            turn.configure_permission({'configOptions': [config]}, 'restored')
        turn.adapter.report_permission.assert_not_called()
        turn.request.return_value = {'configOptions': [dict(config, currentValue='auto')]}
        turn.configure_permission({'configOptions': [config]}, 'restored')
        turn.request.assert_called_with('session/set_config_option', {
            'sessionId': 'restored', 'configId': 'allow_all', 'value': 'auto'})
        self.assertEqual(turn.effective_permission, 'auto')

    def test_goose_auto_cannot_select_its_unsupervised_auto_value(self):
        turn = self.turn('goose', 'auto')
        info = {'modes': {'availableModes': [{'id': 'auto'}, {'id': 'approve'}]}}
        turn.configure_permission(info, 'new')
        turn.request.assert_called_once_with('session/set_mode', {'sessionId': 'new', 'modeId': 'approve'})
        self.assertEqual(turn.effective_permission, 'ask')

    def test_python_kimi_yolo_is_never_used_for_automatic_review(self):
        turn = self.turn('kimi', 'auto')
        turn.configure_permission({'modes': {'availableModes': [
            {'id': 'default'}, {'id': 'yolo'}]}}, 'kimi')
        turn.request.assert_called_once_with('session/set_mode', {'sessionId': 'kimi', 'modeId': 'default'})
        self.assertEqual(turn.effective_permission, 'ask')

    def test_custom_peer_with_only_model_config_cannot_claim_supervision(self):
        turn = self.turn('custom', 'ask')
        with self.assertRaisesRegex(ValueError, '受限权限'):
            turn.configure_permission({'configOptions': [
                {'id': 'model', 'category': 'model', 'options': [{'value': 'ask'}]}]}, 'new')
        turn.request.assert_not_called()
        turn.adapter.report_permission.assert_not_called()


if __name__ == '__main__':
    unittest.main()
