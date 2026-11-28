"""Check local package bytes and main-skill references; no installation or network."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile
from xml.etree import ElementTree as ET

def run(root, word_smoke):
    manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
    for item in manifest['files']:
        p=root/item['path']
        assert p.is_file(), 'Missing: '+item['path']
        data=p.read_bytes()
        assert len(data)==item['bytes'], 'Size mismatch: '+item['path']
        assert hashlib.sha256(data).hexdigest()==item['sha256'], 'Hash mismatch: '+item['path']
    names=[]
    for entry in sorted((root/'skills').glob('*/SKILL.md')):
        text=entry.read_text(encoding='utf-8-sig')
        m=re.search(r'^name:\s*[\'"]?([a-z0-9-]+)',text,re.M)
        assert text.startswith('---') and m, 'Missing frontmatter: '+str(entry)
        name=m[1]
        assert name==entry.parent.name, 'Folder/name mismatch: '+name
        assert name not in names, 'Duplicate skill: '+name
        names.append(name)
        assert re.search(r'^description:\s*\S',text,re.M), 'Missing description: '+name
        with ZipFile(root/'单技能导入包'/(name+'.zip')) as z:
            assert z.testzip() is None
            assert name+'/SKILL.md' in z.namelist(), 'Wrong single-skill ZIP layout: '+name
            assert z.read(name+'/SKILL.md')==entry.read_bytes()
    assert len(names)==manifest['skill_count'], 'Unexpected skill count'
    main=root/'skills/dashixiong-research-supervisor'
    refs=0
    for p in [main/'SKILL.md',*sorted((main/'references').glob('*.md'))]:
        markdown=p.read_text(encoding='utf-8')
        markdown=re.sub(r'```.*?```','',markdown,flags=re.S)
        markdown=re.sub(r'`[^`]+`','',markdown)
        for link in re.findall(r'\]\(([^)]+)\)',markdown):
            link=link.split(' ',1)[0].strip('<>')
            if urlsplit(link).scheme or link.startswith('#'): continue
            target=(p.parent/unquote(link.split('#',1)[0])).resolve()
            assert target.is_relative_to(root.resolve()), 'Reference leaves package: '+link
            assert target.exists(), 'Broken reference: '+str(p)+': '+link
            refs+=1
    conversion='not requested'
    if word_smoke:
        node=shutil.which('node')
        assert node, 'Node.js is required for --word-smoke'
        with tempfile.TemporaryDirectory(prefix='academic-skill-qa-') as temp:
            source=Path(temp)/'report.md'
            out=Path(temp)/'report.docx'
            source.write_text('# Export test\n\nEquation $p=k y$.\n\n| Item | Value |\n| --- | --- |\n| RMSE | 12.5 kN/m |\n',encoding='utf-8')
            r=subprocess.run([node,str(main/'scripts/md2docx.js'),str(source),str(out)],capture_output=True,text=True,timeout=40)
            assert r.returncode==0, r.stderr or r.stdout
            with ZipFile(out) as z:
                assert z.testzip() is None
                xml=ET.fromstring(z.read('word/document.xml'))
                assert len(xml.findall('.//{http://schemas.openxmlformats.org/officeDocument/2006/math}oMath'))==1
                assert len(xml.findall('.//{http://schemas.openxmlformats.org/wordprocessingml/2006/main}tbl'))==1
                assert '12.5 kN/m' in ''.join(xml.itertext())
        conversion='passed: Word, native equation and table'
    return {'files_verified':len(manifest['files']),'skills':len(names),'main_relative_references':refs,'word_smoke':conversion,'scope':'Package checks only; platform discovery and model behavior need the included acceptance prompts.'}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root',type=Path,default=Path(__file__).resolve().parents[1])
    parser.add_argument('--word-smoke',action='store_true')
    args=parser.parse_args()
    print(json.dumps(run(args.root,args.word_smoke),ensure_ascii=False,indent=2))
