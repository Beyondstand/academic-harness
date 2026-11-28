from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import letter
import sys
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT.parents[1]/'software'))
from paper_source import intake
from pypdf import PdfReader
source=PdfReader(ROOT.parents[1]/'software/sample/paper-demo.pdf')
first=source.pages[0].extract_text().splitlines()
second=source.pages[1].extract_text().splitlines()
target=ROOT/'long-paper.pdf'
c=canvas.Canvas(str(target),pagesize=letter)
for page in range(1,31):
    c.setFont('Helvetica',10)
    lines=first if page==25 else second if page==30 else [f'SYNTHETIC CONTEXT PAGE {page}']+[f'Context-only page {page}, sentence {i}. No numerical model is specified on this page. SLOW_FIXTURE' for i in range(12)]
    y=745
    for line in lines:c.drawString(40,y,line);y-=25
    c.showPage()
c.save()
p=intake('long-paper.pdf',target.read_bytes())
assert len(p['pages'])==30
assert ''.join(x['text'] for chunk in p['chunks'] for x in chunk['parts'])==''.join(x['text'] for x in p['pages'])
print({'pages':len(p['pages']),'chunks':len(p['chunks']),'all_characters_covered':True})
