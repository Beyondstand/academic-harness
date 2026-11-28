from pathlib import Path
from copy import deepcopy
from io import BytesIO
from zipfile import ZipFile
import base64
import hashlib
import json
import sys
import threading
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parent
APP=ROOT.parents[1]/'software'
sys.path.insert(0,str(APP))
import paper_flow as flow
from paper_source import intake
from paper_demo import seed
from paper_export import project_zip
from app import Projects

class PaperTests(unittest.TestCase):
    def project(self):
        project={'title':'Test'}
        paper=flow.ensure(project)
        paper['source']=intake('paper-demo.pdf',(APP/'sample/paper-demo.pdf').read_bytes())
        seed(paper,APP)
        return project,paper

    def test_full_document_and_every_character(self):
        source=intake('long-paper.pdf',(ROOT/'long-paper.pdf').read_bytes())
        self.assertEqual(source['page_count'],30)
        self.assertIn('Baseline equation',source['pages'][24]['text'])
        self.assertIn('validation t=',source['pages'][29]['text'])
        self.assertEqual(''.join(p['text'] for p in source['pages']),''.join(p['text'] for c in source['chunks'] for p in c['parts']))
        self.assertTrue(all(len(c['pages'])<=4 for c in source['chunks']))

    def test_invalid_source_and_missing_references(self):
        _,q=self.project()
        with self.assertRaises(ValueError):flow.source_reference({'page':31,'quote':'fake'},q['source'],[1,2])
        ref=flow.source_reference({'page':1,'quote':'not in original'},q['source'],[1,2])
        self.assertEqual(ref['status'],'unlocated')
        self.assertIsNone(flow.infer_tolerance('100.000','no value'))

    def test_native_word_math_is_not_silently_dropped(self):
        from docx import Document
        from docx.oxml import parse_xml
        from latex2mathml.converter import convert as to_mathml
        from mathml2omml import convert as to_omml
        doc=Document();math=to_omml(to_mathml(r'\sqrt{x}+\frac{a}{b}+z_2^3'))
        if 'xmlns:m=' not in math:math=math.replace('<m:oMath','<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',1)
        doc.add_paragraph()._p.append(parse_xml(math));buf=BytesIO();doc.save(buf)
        source=intake('math.docx',buf.getvalue())
        content=' '.join(p['text'] for p in source['pages'])
        self.assertIn('sqrt(x)',content);self.assertIn('(a)/(b)',content);self.assertIn('z',content)
        self.assertTrue(source['warnings'])

    def test_precision_near_zero_and_no_universal_percent(self):
        self.assertAlmostEqual(flow.infer_tolerance('0.0000','y=0.0000')['absolute'],0.00005)
        self.assertAlmostEqual(flow.infer_tolerance('12.500','y=12.500')['absolute'],0.0005)
        self.assertEqual(flow.infer_tolerance('12.500','y=12.500')['relative'],0)

    def test_job_hides_all_nontraining_reference_values(self):
        _,q=self.project();job=flow.execution_job(q)
        self.assertTrue(all(set(c)=={'id','inputs'} for c in job['cases']))
        self.assertEqual(len(job['training']),4)
        self.assertNotIn('source',job)
        self.assertNotIn('api_key',json.dumps(job))

    def test_duplicate_training_validation_rejected(self):
        _,q=self.project();raw=json.loads((APP/'sample/paper-demo.json').read_text(encoding='utf-8'))['program']
        q['analysis']['anchors'][-1]['inputs']=deepcopy(q['analysis']['anchors'][6]['inputs'])
        with self.assertRaisesRegex(ValueError,'重叠'):flow.validate_program(raw,q)

    def test_unknown_dependencies_and_no_anchor_invention(self):
        _,q=self.project();raw=json.loads((APP/'sample/paper-demo.json').read_text(encoding='utf-8'))['program']
        raw['code']='import subprocess\n'+raw['code']
        with self.assertRaises(ValueError):flow.validate_program(raw,q)
        raw['code']=q['program']['code'];raw['case_ids']=['nonexistent']
        with self.assertRaises(ValueError):flow.validate_program(raw,q)

    def test_actual_solver_failures_pending_states_and_one_use_ticket(self):
        sys.path.insert(0,str(APP/'static/compute'))
        from runner import compute_job
        _,q=self.project();job=flow.execution_job(q);actual=compute_job(job)
        for row in actual['predictions']:row['baseline']['y']+=0.1
        result=flow.compare_execution(q,{'ticket':job['ticket'],'code_sha256':job['code_sha256'],'result':actual})
        self.assertEqual(result['checks'][0]['status'],'failed')
        with self.assertRaises(ValueError):flow.compare_execution(q,{'ticket':job['ticket'],'code_sha256':job['code_sha256'],'result':actual})
        _,q=self.project();q['program']['cases']=[c for c in q['program']['cases'] if c['role']!='validation']
        q['program']['rollback_parameters']=None;q['program']['cases'][0]['tolerances']['y']=None
        job=flow.execution_job(q);r=flow.compare_execution(q,{'ticket':job['ticket'],'code_sha256':job['code_sha256'],'result':compute_job(job)})
        self.assertEqual(r['checks'][0]['status'],'pending')
        self.assertEqual(r['checks'][2]['status'],'pending');self.assertEqual(r['checks'][3]['status'],'pending')

    def test_late_model_result_and_old_error_cannot_overwrite(self):
        store=Projects();p=store.create({'kind':'custom','title':'Race'})
        p=store.execute(p['id'],'paper/import',{'name':'paper-demo.pdf','content_base64':base64.b64encode((APP/'sample/paper-demo.pdf').read_bytes()).decode()})
        fixture=json.loads((APP/'sample/paper-demo.json').read_text(encoding='utf-8'))['parts']['0']
        entered,release=threading.Event(),threading.Event();errors=[]
        def slow(*args,**kwargs):entered.set();release.wait(5);return json.dumps(fixture,ensure_ascii=False)
        def analyze():
            try:store.execute(p['id'],'paper/chunk',{'index':0,'model':'fixture','endpoint':'http://127.0.0.1:1'})
            except Exception as e:errors.append(str(e))
        with patch('paper_flow.complete',slow):
            worker=threading.Thread(target=analyze);worker.start();self.assertTrue(entered.wait(5))
            store.execute(p['id'],'paper/cancel',{});release.set();worker.join(5)
        self.assertTrue(errors);self.assertIsNone(store.read(p['id'])['paper']['analysis'])
        p=store.execute(p['id'],'paper/demo',{});job=store.execute(p['id'],'paper/job',{})['job']
        with self.assertRaises(ValueError):store.execute(p['id'],'paper/error',{'generation':'stale','message':'old failure'})
        self.assertEqual(store.read(p['id'])['paper']['run_ticket'],job['ticket'])

    def test_package_hashes_and_original_bytes(self):
        p,q=self.project();original=(APP/'sample/paper-demo.pdf').read_bytes()
        with ZipFile(BytesIO(project_zip(p,original))) as z:
            manifest=json.loads(z.read('paper-project/manifest.json'))
            self.assertEqual(z.read('paper-project/source/paper-demo.pdf'),original)
            for item in manifest['files']:
                data=z.read('paper-project/'+item['path'])
                self.assertEqual(hashlib.sha256(data).hexdigest(),item['sha256'])
            self.assertIn('paper-project/model.py',z.namelist());self.assertIn('paper-project/verify.py',z.namelist())

if __name__=='__main__':unittest.main(verbosity=2)
