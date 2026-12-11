"""Real daemon storage and recovery checks; no model account required."""
import json
import recovery
from local_setup import custom
import unittest

class Presentation(unittest.TestCase):
 setUp=recovery.Recovery.setUp
 tearDown=recovery.Recovery.tearDown
 start=recovery.Recovery.start
 stop=recovery.Recovery.stop
 rpc=recovery.Recovery.rpc
 wait=recovery.Recovery.wait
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

 def test_rejects_partial_groups_fifo_and_keeps_old_text(self):
  import os, sqlite3
  self.start()
  good=self.home/'good.txt';good.write_text('original')
  fifo=self.home/'pipe';os.mkfifo(fifo)
  before=self.rpc('snapshot')['messages']
  for files in [[{'path':str(good)},{'path':str(self.home/'missing')}],[{'path':str(fifo)}]]:
   with self.assertRaises(RuntimeError): self.rpc('present_files',{'files':files})
  self.assertEqual(self.rpc('snapshot')['messages'],before)
  self.assertEqual(list((self.home/'presentations').iterdir()),[])
  self.stop()
  with sqlite3.connect(self.home/'personal.sqlite') as db:
   state=json.loads(db.execute('select body from agents_workspace').fetchone()[0])
   member=state['members'][state['main']]
   member['messages'].append(dict(id='legacy',role='assistant',text='old readable text',reply_to='',status='sent',at='0'))
   db.execute('update agents_workspace set body=?',(json.dumps(state),))
  self.start()
  restored=self.rpc('snapshot')['messages'][-1]
  self.assertEqual(restored['text'],'old readable text');self.assertEqual(restored['content'],[])

 def test_attachment_preview_survives_draft_reload_and_send(self):
  self.start()
  settings=custom(self.rpc('snapshot')['settings'])
  proof=self.rpc('connect_agent',settings)
  self.rpc('complete_setup',{**settings,'name':'小满','connection':proof})
  folder=self.home/'attachments'/'group';folder.mkdir(parents=True)
  path=folder/'input.gif';path.write_bytes(b'GIF89a')
  text='read attachment\n- `'+str(path)+'`'
  preview=self.rpc('attachment_preview',{'text':text})
  self.assertEqual(preview['files'][0]['kind'],'image')
  self.rpc('chat',{'id':'attached','text':text})
  stored=next(m for m in self.rpc('snapshot')['messages'] if m['id']=='attached')
  self.assertEqual(json.loads(stored['content'][0]['data']),preview)
  self.stop();self.start()
  self.assertEqual(self.rpc('attachment_preview',{'text':text}),preview)

 def test_codex_transport_registers_calls_and_refreshes_tools(self):
  import uuid
  fake=self.home/'fake-codex'
  fake.write_text(r'''#!/usr/bin/env python3
import json, pathlib, sys
root=pathlib.Path.cwd()
def emit(v): print(json.dumps(v),flush=True)
for line in sys.stdin:
 v=json.loads(line)
 with (root/'requests.jsonl').open('a') as f: f.write(json.dumps(v)+'\n')
 method=v.get('method')
 if method=='initialize': emit({'id':v['id'],'result':{}})
 elif method=='account/read': emit({'id':v['id'],'result':{'requiresOpenaiAuth':False}})
 elif method in ('thread/start','thread/resume'):
  if method=='thread/start': assert 'present_files' in [t['name'] for t in v['params']['dynamicTools']]
  emit({'id':v['id'],'result':{'sandbox':{'type':'readOnly'},'approvalsReviewer':'user','approvalPolicy':'on-request','thread':{'id':'native-thread'}}})
 elif method=='turn/start':
  emit({'id':v['id'],'result':{'turn':{'id':'turn'}}})
  emit({'id':'media-call','method':'item/tool/call','params':{'tool':'present_files','arguments':{'files':[{'path':'item.txt'}],'caption':'CODEX_TRANSPORT'}}})
 elif v.get('id')=='media-call':
  assert v['result']['success'],v
  emit({'method':'item/completed','params':{'item':{'type':'agentMessage','text':'displayed'}}})
  emit({'method':'turn/completed','params':{'turn':{'status':'completed'}}})
''')
  fake.chmod(0o700)
  (self.home/'item.txt').write_text('transport evidence')
  self.start()
  state=self.rpc('snapshot');settings=state['settings']
  settings.update(kernel='codex',codex_path=str(fake),workspace=str(self.home))
  proof=self.rpc('connect_agent',settings)
  self.rpc('complete_setup',{**settings,'name':'小满','connection':proof})
  for index in range(3):
   if index==2:
    binding=next((self.home/'agents').glob('*/codex-*.json'))
    saved=json.loads(binding.read_text());saved['tool_schema']='old schema';binding.write_text(json.dumps(saved))
   self.rpc('chat',{'id':str(uuid.uuid4()),'text':'present item'})
   self.wait(lambda: len([m for m in self.rpc('snapshot')['messages'] if m.get('content')])==index+1,timeout=10)
   self.wait(lambda:self.rpc('snapshot')['main_status']=='idle',timeout=10)
  calls=[json.loads(line) for line in (self.home/'requests.jsonl').read_text().splitlines()]
  self.assertEqual([c['method'] for c in calls if c.get('method') in ('thread/start','thread/resume')],['thread/start','thread/resume','thread/start'])

if __name__=='__main__':
 import unittest
 unittest.main()
