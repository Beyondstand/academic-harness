"""Explicitly labeled synthetic example; never substituted for user documents."""
import hashlib
import json
from paper_flow import validate_program, merge_parts


def seed(paper, app_root):
    original = (app_root / 'sample/paper-demo.pdf').read_bytes()
    if not paper['source'] or paper['source']['sha256'] != hashlib.sha256(original).hexdigest():
        raise ValueError('预置示例只能用于随软件提供的同一份合成文献。')
    fixture = json.loads((app_root / 'sample/paper-demo.json').read_text(encoding='utf-8'))
    paper['parts'] = fixture['parts']
    merge_parts(paper)
    paper['direction'] = '合成演示：联合标定幅值系数和阻尼修正；验证工况独立于训练。'
    paper['program'] = validate_program(fixture['program'], paper)
    paper.update(status='generated', result=None, run_ticket=None, provenance='preset-synthetic-example')
