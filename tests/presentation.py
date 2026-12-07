"""Real daemon storage and recovery checks; no model account required."""
import json
from recovery import Recovery

class Presentation(Recovery):
 def test_files_survive_restart_and_source_removal(self):
  self.start()
  source=self.home/'sample.gif'; source.write_bytes(b'GIF89a')
  old=self.rpc('snapshot')
  result=self.rpc('present_files',{'files':[{'path':str(source)}],'caption':'Gallery'})
  message=self.rpc('snapshot')['messages'][-1]
  content=message['content'][0]
  self.assertEqual(content['id'],result['presentationId'])
  self.assertEqual(content['agent_id'],old['selected_agent_id'])
  self.assertEqual(content['session'],old['pi_session'])
  stored=json.loads(content['data'])['files'][0]
  self.assertEqual(stored['kind'],'image')
  source.unlink(); self.stop(); self.start()
  self.assertEqual(self.rpc('snapshot')['messages'][-1],message)
  from pathlib import Path
  self.assertEqual(Path(stored['path']).read_bytes(),b'GIF89a')
  with self.assertRaises(RuntimeError): self.rpc('present_files',{'files':[{'path':str(source)}]})
  with self.assertRaises(RuntimeError): self.rpc('present_files',{'files':[]})
  self.assertEqual(len(self.rpc('snapshot')['messages']),len(old['messages'])+1)

if __name__=='__main__':
 import unittest
 unittest.main()
