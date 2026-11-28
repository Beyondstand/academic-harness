from pathlib import Path
from zipfile import ZipFile
import hashlib
import json
import subprocess
import sys

ROOT=Path(__file__).resolve().parent
archive=Path(sys.argv[1]) if len(sys.argv)>1 else ROOT/'browser-flow/project.zip'
dest=ROOT/'independent-replay'
dest.mkdir(exist_ok=True)
with ZipFile(archive) as z:
    for name in z.namelist():assert (dest/name).resolve().is_relative_to(dest.resolve())
    assert z.testzip() is None
    z.extractall(dest)
root=dest/'paper-project'
manifest=json.loads((root/'manifest.json').read_text(encoding='utf-8'))
for item in manifest['files']:
    data=(root/item['path']).read_bytes()
    assert hashlib.sha256(data).hexdigest()==item['sha256']
for script in ['run.py','verify.py']:
    result=subprocess.run([sys.executable,'-B','-X','utf8',script],cwd=root,capture_output=True,text=True,encoding='utf-8')
    assert result.returncode==0,result.stderr+result.stdout
result=json.loads((root/'results.json').read_text(encoding='utf-8'))
assert all(x['status']=='passed' for x in result['checks'])
assert len(result['parameters'])==2
print(json.dumps({'engineering_files':len(manifest['files']),'run_py':'passed','verify_py':'passed','checks':result['checks'],'runtime':result['runtime']},ensure_ascii=False))
