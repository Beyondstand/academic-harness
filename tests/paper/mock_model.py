"""Protocol fixture only. It tests integrations, not a real model's research quality."""
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from copy import deepcopy
import json
import re
import sys
import time

ROOT=Path(__file__).resolve().parent
fixture=json.loads((ROOT.parents[1]/'software/sample/paper-demo.json').read_text(encoding='utf-8'))
seen=set(); analyses=0; generations=0

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args):pass
    def do_GET(self):
        global analyses,generations
        if self.path == '/reset':
            seen.clear();analyses=generations=0
        body=json.dumps({'pages':sorted(seen),'analyses':analyses,'generations':generations}).encode()
        self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
    def do_POST(self):
        global analyses,generations
        data=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        content=data['messages'][1]['content']
        text=content if isinstance(content,str) else next(x['text'] for x in content if x['type']=='text')
        if '本分段原文：' in text:
            analyses+=1
            parts=json.loads(text.split('本分段原文：',1)[1]);pages={p['page'] for p in parts};seen.update(pages)
            body_text='\n'.join(p['text'] for p in parts)
            if 'SLOW_FIXTURE' in body_text:time.sleep(1.3)
            base=deepcopy(fixture['parts']['0'])
            result={k:[] for k in ['equations','parameters','conditions','algorithm','anchors','directions','gaps']}
            result.update(title='Synthetic long paper',summary='本分段已按测试协议读取，实际研究内容为合成算例。')
            for field in ['equations','parameters','conditions','algorithm','anchors']:
                for row in base[field]:
                    record=deepcopy(row)
                    # Long fixture moves original page 1 to 25, page 2 to 30.
                    record['source']['page']=25 if record['source']['page']==1 else 30
                    quote=record['source']['quote']
                    if record['source']['page'] in pages and re.sub(r'\s+','',quote) in re.sub(r'\s+','',body_text):
                        result[field].append(record)
            if 25 in pages:result['directions']=base['directions']
            result['gaps']=['这是协议测试替身，不是实际 AI 研究质量评估。']
        else:
            generations+=1
            marker='结构化证据：'
            context=json.JSONDecoder().raw_decode(text.split(marker,1)[1])[0]
            result=deepcopy(fixture['program']);result['case_ids']=[r['id'] for r in context['anchors']]
            if data.get('model')=='repair-fixture' and '上一版实际执行异常' not in text:
                result['code'] += '\n_original_revised = revised\ndef revised(inputs,parameters):\n raise RuntimeError("repair_me")\n'
            if data.get('model')=='wrong-numeric':
                result['code'] += '\n_original_baseline=baseline\ndef baseline(inputs):\n return {"y":_original_baseline(inputs)["y"]+0.1}\n'
        body=json.dumps({'choices':[{'message':{'content':json.dumps(result,ensure_ascii=False)}}]},ensure_ascii=False).encode()
        self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)

if __name__=='__main__':
    server=ThreadingHTTPServer(('127.0.0.1',51298),Handler)
    print('Mock model ready on 51298',flush=True);server.serve_forever()
