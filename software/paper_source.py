"""Whole-document intake in memory; no generated code runs on the host."""
from io import BytesIO
from pathlib import PurePath
from zipfile import ZipFile, BadZipFile
import hashlib
import re
import uuid

from pypdf import PdfReader
from docx import Document
from docx.oxml.ns import qn

MAX_BYTES = 25 * 1024 * 1024
MAX_TEXT = 8_000_000
CHUNK_CHARS = 11_000


def plain(value):
    return re.sub(r'[\x00-\x08\x0b\x0e-\x1f]', '', str(value)).strip()


def _omml(element):
    tag = element.tag.rsplit('}', 1)[-1]
    children = list(element)
    if tag in ('rPr', 'ctrlPr', 'pPr', 'fPr', 'sSupPr', 'sSubPr'):
        return ''
    if tag == 't':
        return element.text or ''
    if tag == 'f':
        return '(' + ''.join(_omml(x) for x in element.findall(qn('m:num'))) + ')/(' + ''.join(_omml(x) for x in element.findall(qn('m:den'))) + ')'
    if tag in ('sSup', 'sSub'):
        base = ''.join(_omml(x) for x in element.findall(qn('m:e')))
        suffix = 'sup' if tag == 'sSup' else 'sub'
        return base + ('^' if tag == 'sSup' else '_') + '(' + ''.join(_omml(x) for x in element.findall(qn('m:' + suffix))) + ')'
    if tag == 'sSubSup':
        return ''.join(_omml(x) for x in element.findall(qn('m:e'))) + '_(' + ''.join(_omml(x) for x in element.findall(qn('m:sub'))) + ')^(' + ''.join(_omml(x) for x in element.findall(qn('m:sup'))) + ')'
    if tag == 'rad':
        degree = ''.join(_omml(x) for x in element.findall(qn('m:deg')))
        body = ''.join(_omml(x) for x in element.findall(qn('m:e')))
        return ('root(' + degree + ', ' if degree else 'sqrt(') + body + ')'
    if tag == 'nary':
        symbol = element.find(qn('m:naryPr') + '/' + qn('m:chr'))
        operator = symbol.get(qn('m:val'), 'sum/integral') if symbol is not None else 'sum/integral'
        return operator + '_(' + ''.join(_omml(x) for x in element.findall(qn('m:sub'))) + ')^(' + ''.join(_omml(x) for x in element.findall(qn('m:sup'))) + ')(' + ''.join(_omml(x) for x in element.findall(qn('m:e'))) + ')'
    if tag in ('limLow', 'limUpp'):
        return ''.join(_omml(x) for x in element.findall(qn('m:e'))) + ('_(' if tag == 'limLow' else '^(') + ''.join(_omml(x) for x in element.findall(qn('m:lim'))) + ')'
    if tag == 'm':
        return '[' + '; '.join(', '.join(_omml(x) for x in row.findall(qn('m:e'))) for row in element.findall(qn('m:mr'))) + ']'
    if tag == 'func':
        return ''.join(_omml(x) for x in element.findall(qn('m:fName'))) + '(' + ''.join(_omml(x) for x in element.findall(qn('m:e'))) + ')'
    return ''.join(_omml(x) for x in children)


def _word_text(element):
    result = []
    for child in element:
        if child.tag in (qn('m:oMath'), qn('m:oMathPara')):
            result.append(_omml(child))
        elif child.tag == qn('w:t'):
            result.append(child.text or '')
        elif child.tag in (qn('w:br'), qn('w:tab')):
            result.append(' ')
        else:
            result.append(_word_text(child))
    return ''.join(result)


def split_chunks(pages, budget=CHUNK_CHARS, max_pages=4):
    chunks, parts, count = [], [], 0
    def flush():
        nonlocal parts, count
        if parts:
            chunks.append({'index': len(chunks), 'pages': sorted({p['page'] for p in parts}), 'parts': parts})
        parts, count = [], 0
    for page in pages:
        if max_pages and len({p['page'] for p in parts}) >= max_pages and page['page'] not in {p['page'] for p in parts}:
            flush()
        text = page['text']
        if not text.strip():
            if count + 300 > budget: flush()
            parts.append({'page': page['page'], 'part': 1, 'text': '', 'needs_image': True})
            count += 300
            continue
        # Every character is covered, including a single page longer than the budget.
        for offset in range(0, len(text), budget):
            block = text[offset:offset + budget]
            if count + len(block) + 100 > budget: flush()
            parts.append({'page': page['page'], 'part': offset // budget + 1, 'text': block, 'needs_image': page['needs_image']})
            count += len(block) + 100
    flush()
    return chunks


def intake(name, content):
    name = re.sub(r'[<>:"|?*]', '_', plain(name.replace('\\', '/').split('/')[-1]))
    suffix = PurePath(name).suffix.lower()
    if not content or len(content) > MAX_BYTES or len(name) > 200:
        raise ValueError('请选择不超过 25 MB 的非空文献。')
    if suffix not in ('.pdf', '.docx', '.txt', '.md'):
        raise ValueError('文献复现支持 PDF、DOCX、TXT 和 Markdown。')
    pages, locator, warnings = [], '页', []
    if suffix == '.pdf':
        try:
            pdf = PdfReader(BytesIO(content))
            if pdf.is_encrypted: raise ValueError('请先解锁 PDF。')
            if len(pdf.pages) > 1000: raise ValueError('本次文献超过 1,000 页；请按研究章节拆分，未进行截断处理。')
            for i, page in enumerate(pdf.pages):
                text = plain(page.extract_text() or '')
                pages.append({'page': i + 1, 'text': text, 'needs_image': len(text) < 100 or bool(re.search(r'[=∫∑√]|(?:Fig(?:ure)?|Table|图|表)\s*[\d一二三]', text, re.I))})
        except ValueError:
            raise
        except Exception as error:
            raise ValueError('PDF 无法完整读取，请检查文件或另存后重试。') from error
    elif suffix == '.docx':
        locator = '段/表'
        try:
            with ZipFile(BytesIO(content)) as z:
                if sum(x.file_size for x in z.infolist()) > 64 * 1024 * 1024:
                    raise ValueError('DOCX 解压内容超过 64 MB。')
            document = Document(BytesIO(content))
            if document.element.xpath('.//m:oMath'):
                warnings.append('Word 原生公式已转为可读符号；复杂排版仍需对照原文，必要时另附 PDF。')
            for element in document.element.body:
                if element.tag == qn('w:sectPr'): continue
                if element.tag == qn('w:tbl'):
                    text = '\n'.join(' | '.join(_word_text(cell) for cell in row.findall(qn('w:tc'))) for row in element.findall(qn('w:tr')))
                else: text = _word_text(element)
                if text.strip(): pages.append({'page': len(pages) + 1, 'text': plain(text), 'needs_image': False})
        except (BadZipFile, KeyError) as error:
            raise ValueError('DOCX 无法读取。') from error
    else:
        locator = '文本段'
        try: text = content.decode('utf-8-sig')
        except UnicodeDecodeError:
            try: text = content.decode('gb18030')
            except UnicodeDecodeError as error: raise ValueError('请把文本另存为 UTF-8。') from error
        for block in re.split(r'\f|(?:\r?\n){3,}', text):
            if block.strip(): pages.append({'page': len(pages) + 1, 'text': plain(block), 'needs_image': False})
    if not pages: raise ValueError('没有找到可读取内容。扫描 PDF 可使用支持图像的模型。')
    text_size = sum(len(p['text']) for p in pages)
    if text_size > MAX_TEXT:
        raise ValueError('完整文献文字超过 800 万字符，请按研究章节拆分；未使用截断摘录冒充全文。')
    chunks = split_chunks(pages, max_pages=4 if suffix == '.pdf' else 0)
    preview = {'equations': [], 'parameters': [], 'figures': []}
    for page in pages:
        for line in page['text'].splitlines():
            line = line.strip()
            if not line or len(line) > 500: continue
            record = {'text': line, 'page': page['page'], 'status': 'candidate'}
            if re.search(r'[=∫∑√]', line):
                preview['equations'].append(record)
                if re.search(r'=\s*[-+]?\d', line): preview['parameters'].append(record)
            if re.search(r'^(?:Fig(?:ure)?\.?|Table|图|表)\s*[\d一二三]', line, re.I): preview['figures'].append(record)
    return {'id': uuid.uuid4().hex, 'name': name, 'sha256': hashlib.sha256(content).hexdigest(),
            'page_count': len(pages), 'locator_kind': locator, 'pages': pages,
            'text_chars': text_size, 'chunks': chunks, 'preview': preview,
            'warnings': warnings,
            'image_pages': [p['page'] for p in pages if p['needs_image']],
            'needs_ocr': [p['page'] for p in pages if len(p['text'].strip()) < 50]}
