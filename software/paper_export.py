"""Memory-only reports and independently runnable engineering ZIPs."""
from io import BytesIO, StringIO
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import csv
import hashlib
import json
import re

from docx.oxml import parse_xml
from documents import report_document, add_text, add_table
from paper_flow import ensure, digest

ROOT = Path(__file__).resolve().parent
LABELS = {'passed': '通过', 'failed': '未通过', 'pending': '待核/未运行'}


def source_label(ref, paper):
    return f"第 {ref['page']} {paper['source']['locator_kind']} · {ref.get('locator', '')} · {ref.get('status', '')}"


def report(project, *, include_result=False):
    paper = ensure(project)
    if not paper['source']: raise ValueError('请先输入文献。')
    analysis, program, result = paper['analysis'], paper['program'], paper['result']
    if include_result and not result: raise ValueError('尚未取得实际运行结果，可先导出拆解报告。')
    doc = report_document('文献复现与验证报告' if include_result else '文献拆解报告', project['title'])
    doc.add_paragraph(f"文献：{paper['source']['name']}\n原文件 SHA256：{paper['source']['sha256']}")
    done = len(paper['parts'])
    total = len(paper['source']['chunks'])
    doc.add_paragraph(f"全文 {paper['source']['page_count']} {paper['source']['locator_kind']}，已处理 {done}/{total} 个完整分段。扫描页与图像定位需对照原图核验。")
    if not analysis:
        doc.add_paragraph('已导入完整文献，尚未完成模型结构化拆解。以下仅为本地候选，不是已确认的数学模型。')
        for row in paper['source']['preview']['equations'][:100]:
            doc.add_paragraph(f"第 {row['page']} {paper['source']['locator_kind']}：{row['text']}")
    else:
        doc.add_heading('研究内容与全文分段记录', level=1)
        for summary in analysis['summaries']:
            doc.add_paragraph('原文定位：' + ', '.join(map(str, summary['pages'])))
            add_text(doc, summary['text'])
        doc.add_heading('公式与模型接口', level=1)
        for i, equation in enumerate(analysis['equations'], 1):
            doc.add_paragraph(f"{i}. {equation.get('role', '')}")
            latex = equation.get('latex', '').strip()
            rendered = False
            if latex and len(latex) <= 6000:
                try:
                    from latex2mathml.converter import convert as to_mathml
                    from mathml2omml import convert as to_omml
                    math = to_omml(to_mathml(latex.strip('$')))
                    if 'xmlns:m=' not in math:
                        math = re.sub(r'<m:oMath(?=[ >])', '<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"', math, count=1)
                    doc.add_paragraph()._p.append(parse_xml(math))
                    rendered = True
                    # Some lightweight Word viewers omit accents/upper limits.
                    # Retain the source's readable expression beside native math.
                    if '\\' not in equation['text']:
                        doc.add_paragraph('原文表达：' + equation['text'])
                except Exception:
                    pass
            if not rendered:
                # Preserve a readable original expression, never expose raw LaTeX markup as an equation.
                readable = equation['text']
                if '\\' in readable: readable = '公式排版请对照原文；计算表达见随附 model.py。'
                doc.add_paragraph(readable)
            ref = equation['source']
            doc.add_paragraph(source_label(ref, paper) + '\n原文：' + ref['quote'])
        doc.add_heading('参数、单位与出处', level=1)
        add_table(doc, ('参数', '值', '单位', '来源'), ((p['name'], p['value'], p['unit'], source_label(p['source'], paper)) for p in analysis['parameters']))
        for field, heading in [('conditions','初边界条件与假设'),('algorithm','求解与离散步骤')]:
            doc.add_heading(heading, level=1)
            for item in analysis[field]:
                doc.add_paragraph(item['text'] + '\n' + source_label(item['source'], paper))
        doc.add_heading('原文数值、图表锚点与容差依据', level=1)
        for a in analysis['anchors']:
            doc.add_paragraph(f"{a['id']} · {a['label']} · {a['kind']} 级 · 用途 {a['role']}\n{source_label(a['source'], paper)}")
            doc.add_paragraph('工况：' + json.dumps(a['inputs'], ensure_ascii=False) + '\n目标：' + json.dumps(a['expected'], ensure_ascii=False))
            doc.add_paragraph('输入单位：' + json.dumps(a.get('input_units', {}), ensure_ascii=False) + '\n输出单位：' + json.dumps(a.get('output_units', {}), ensure_ascii=False))
            for key, tol in a['tolerances'].items():
                doc.add_paragraph(key + '：' + (f"绝对 {tol['absolute']:.8g}，相对 {tol['relative']:.8g}；{tol['basis']}" if tol else '未取得可核对的容差，需要补充。'))
        doc.add_heading('改进方向与证据缺口', level=1)
        if paper['direction']: doc.add_paragraph('本次方向：' + paper['direction'])
        if paper.get('user_notes'):
            doc.add_heading('作者补充（与原文来源分开记录）', level=2)
            add_text(doc, paper['user_notes'])
        for direction in analysis['directions']:
            doc.add_paragraph(direction['title'] + '\n' + direction['mechanism'] + '\n' + direction['test'])
        for gap in analysis['gaps']: doc.add_paragraph(gap, style='List Bullet')
    if program:
        doc.add_heading('代码工程与复跑', level=1)
        doc.add_paragraph(program['description'])
        doc.add_paragraph('model.py SHA256：' + program['code_sha256'])
        doc.add_paragraph('Python：安装 requirements.txt 后运行 python run.py；python verify.py 可重新比较独立保存的输出。工程 ZIP 附全部代码、数据、定位与文件摘要。')
        doc.add_paragraph('MATLAB：所附 .m 为生成工程，未由本工作台执行；运行方法见 MATLAB/README.txt，不将导出视为验证通过。' if program['matlab_status'] != 'not-generated' else '本次尚未生成 MATLAB 模型函数，不能运行或声明 MATLAB 验收通过。')
        for note in program['notes']: doc.add_paragraph(note, style='List Bullet')
    if include_result:
        doc.add_heading('实际执行与数值验收', level=1)
        doc.add_paragraph('执行环境：' + json.dumps(result.get('runtime', {}), ensure_ascii=False))
        doc.add_paragraph('代码摘要：' + result['code_sha256'] + '\n完成时间：' + result['completed_at'])
        add_table(doc, ('检查项', '状态', '证据与边界'), ((c['name'], LABELS[c['status']], c['detail']) for c in result['checks']))
        add_table(doc, ('锚点/输出', '参考', '计算', '绝对误差', '允许误差', '状态'),
                  ((r['case_id'] + '/' + r['output'] + ' (' + r.get('unit','未标注') + ')', f"{r['expected']:.8g}", f"{r['observed']:.8g}", f"{r['absolute_error']:.6g}", f"{r['allowed_error']:.6g}" if r['allowed_error'] is not None else '待定', LABELS[r['status']]) for r in result['rows']))
        doc.add_heading('改进对照与退化结果', level=1)
        doc.add_paragraph(json.dumps(result['metrics'], ensure_ascii=False, indent=2) if result['metrics'] else '没有独立验证数据，改进准确度未获验证。')
        for row in result['rollbacks']:
            doc.add_paragraph(f"{row['case_id']}/{row['output']}：关闭机制后差值 {row['error']:.6g}，允许 {row['allowed_error']:.6g}，{LABELS[row['status']]}。")
    buffer = BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


RUN_PY = '''"""Re-run the generated model. Run this exported project in your chosen isolated environment."""
from pathlib import Path
import hashlib
import json
from runner import compute_job
from numeric import evaluate
from integrity import check_inputs

root = Path(__file__).resolve().parent
check_inputs(root)
spec = json.loads((root / 'program.json').read_text(encoding='utf-8'))
code = (root / 'model.py').read_text(encoding='utf-8')
assert hashlib.sha256(code.encode()).hexdigest() == spec['program']['code_sha256'], 'Code changed: update and review the experiment record first.'
p = spec['program']
job = {'code':code, 'default_parameters':p['default_parameters'], 'rollback_parameters':p['rollback_parameters'],
       'cases':[{'id':c['id'], 'inputs':c['inputs']} for c in p['cases']],
       'training':[{'inputs':c['inputs'], 'expected':c['expected']} for c in p['cases'] if c['role']=='training']}
raw = compute_job(job)
raw['runtime']['engine'] = 'CPython standalone replay'
(root / 'predictions.json').write_text(json.dumps(raw, ensure_ascii=False, allow_nan=False, indent=2), encoding='utf-8')
result = evaluate(p, raw, spec['source_sha256'])
(root / 'results.json').write_text(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2), encoding='utf-8')
for c in result['checks']: print(c['status'], c['name'], c['detail'])
raise SystemExit(1 if any(c['status']=='failed' for c in result['checks']) else 0)
'''

VERIFY_PY = '''from pathlib import Path
import json
from numeric import evaluate
from integrity import check_inputs
root=Path(__file__).resolve().parent
check_inputs(root)
spec=json.loads((root/'program.json').read_text(encoding='utf-8'))
raw=json.loads((root/'predictions.json').read_text(encoding='utf-8'))
result=evaluate(spec['program'],raw,spec['source_sha256'])
for c in result['checks']: print(c['status'],c['name'],c['detail'])
(root/'verification.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
raise SystemExit(1 if any(c['status']=='failed' for c in result['checks']) else 0)
'''

MATLAB_RUN = '''% Run from this MATLAB directory. Code is generated and needs author review.
p = jsondecode(fileread(fullfile('..','program.json')));
program = p.program;
parameters = program.default_parameters;
cases = program.cases;
training = cases(strcmp({cases.role},'training'));
if ~isempty(training) && exist('fit_model','file') == 2
    fitted = fit_model(training);
    fields = fieldnames(fitted);
    for j=1:numel(fields), parameters.(fields{j})=fitted.(fields{j}); end
end
predictions = struct([]);
for i=1:numel(cases)
    predictions(i).id=cases(i).id;
    predictions(i).baseline=baseline(cases(i).inputs);
    predictions(i).revised=revised(cases(i).inputs,parameters);
    if isempty(program.rollback_parameters)
        predictions(i).rollback=[];
    else
        back=parameters;
        fields=fieldnames(program.rollback_parameters);
        for j=1:numel(fields), back.(fields{j})=program.rollback_parameters.(fields{j}); end
        predictions(i).rollback=revised(cases(i).inputs,back);
    end
end
out.parameters=parameters; out.predictions=predictions;
out.runtime.matlab=version; out.runtime.engine='MATLAB external replay';
out.elapsed_seconds=NaN;
fid=fopen('predictions_matlab.json','w'); fprintf(fid,'%s',jsonencode(out)); fclose(fid);
disp('Saved predictions_matlab.json. Numerical comparisons must use the original cases and tolerances.');
'''

INTEGRITY_PY = '''from pathlib import Path
import hashlib
import json

def check_inputs(root):
    root=Path(root).resolve()
    manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
    protected={'model.py','program.json','numeric.py','runner.py'}
    for item in manifest['files']:
        if item['path'] not in protected and not item['path'].startswith('source/'): continue
        path=(root/item['path']).resolve()
        if not path.is_relative_to(root): raise ValueError('Input path leaves the project.')
        if hashlib.sha256(path.read_bytes()).hexdigest()!=item['sha256']:
            raise ValueError('Original input or code changed: '+item['path']+'. Create a new experiment record before re-verifying.')
'''


def project_zip(project, original=None):
    paper = ensure(project)
    program = paper['program']
    if not program: raise ValueError('请先生成代码工程。')
    spec = {'source_name': paper['source']['name'], 'source_sha256': paper['source']['sha256'],
            'author_notes': paper.get('user_notes', ''), 'direction': paper['direction'], 'program': program}
    files = {'model.py': program['code'].encode(), 'run.py': RUN_PY.encode(), 'verify.py': VERIFY_PY.encode(), 'integrity.py': INTEGRITY_PY.encode(),
             'runner.py': (ROOT/'static/compute/runner.py').read_bytes(), 'numeric.py': (ROOT/'paper_numeric.py').read_bytes(),
             'program.json': json.dumps(spec, ensure_ascii=False, allow_nan=False, indent=2).encode(),
             'decomposition.json': json.dumps(paper['analysis'], ensure_ascii=False, indent=2).encode(),
             'requirements.txt': b'numpy>=2.2,<3\nscipy>=1.14,<2\n',
             'RUN.txt': ('文献复现工程\n\nPython 3.12 或更新版本：\npython -m venv .venv\n.venv\\Scripts\\python.exe -m pip install -r requirements.txt\n.venv\\Scripts\\python.exe run.py\n.venv\\Scripts\\python.exe verify.py\n\nmacOS/Linux 对应使用 .venv/bin/python。\n\nmodel.py 由模型生成，在工作台中使用隔离的 WebAssembly Python 执行。导出后请在你选择的隔离环境中阅读并复跑。\n预测函数只接收工况和已标定参数；参考结果由 numeric.py 独立比较。\nprogram.json 保留逐锚点容差及原文定位。Python 导出环境可能与浏览器运行库不同，结果需重新核验，不承诺逐字节一致。\nMATLAB 工程见 MATLAB/README.txt；未执行项目不会被标为验证通过。\n').encode(),
             '拆解报告.docx': report(project)}
    if original:
        name = paper['source']['name'].replace('/', '_').replace('\\', '_')
        files['source/' + name] = original
    if paper['result']:
        result = paper['result']
        files['results.json'] = json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2).encode()
        files['predictions.json'] = json.dumps({k: v for k, v in result.items() if k in ('parameters','predictions','runtime','elapsed_seconds')}, ensure_ascii=False, allow_nan=False, indent=2).encode()
        files['验证报告.docx'] = report(project, include_result=True)
        output = StringIO(newline='')
        writer = csv.writer(output)
        writer.writerow(['case_id','role','output','unit','expected','baseline','revised','absolute_error','relative_error','allowed_error','status','source_page'])
        for r in result['rows']:
            writer.writerow([r.get(k, '') for k in ('case_id','role','output','unit','expected','baseline','revised','absolute_error','relative_error','allowed_error','status')] + [r['source']['page']])
        files['errors.csv'] = ('\ufeff' + output.getvalue()).encode()
    for name, code in program['matlab_files'].items(): files['MATLAB/'+name] = code.encode()
    if program['matlab_status'] != 'not-generated':
        files['MATLAB/run_all.m'] = MATLAB_RUN.encode()
        files['MATLAB/README.txt'] = ('MATLAB 生成工程，未由工作台执行。\n阅读 baseline.m、revised.m、可选 fit_model.m 后，在本目录运行 run_all。\n需要支持 jsondecode/jsonencode 的 MATLAB（R2016b 或更新）；示例：\nmatlab -batch "run_all"\n较早版本可在 MATLAB 界面运行 run_all。\n输出 predictions_matlab.json，不把生成代码或导出工程当作已通过验证。\n').encode()
    else:
        files['MATLAB/README.txt'] = '本次没有生成可用的 MATLAB 模型函数；请使用 Python 工程，不能把本目录当成 MATLAB 已运行的证据。\n'.encode()
    files['manifest.json'] = json.dumps({'source_sha256': paper['source']['sha256'],
                                        'files': [{'path': k, 'bytes': len(v), 'sha256': hashlib.sha256(v).hexdigest()} for k,v in sorted(files.items())]},ensure_ascii=False,indent=2).encode()
    buffer = BytesIO()
    with ZipFile(buffer, 'w', compression=ZIP_DEFLATED) as archive:
        for name, value in files.items(): archive.writestr('paper-project/' + name, value)
    return buffer.getvalue()
