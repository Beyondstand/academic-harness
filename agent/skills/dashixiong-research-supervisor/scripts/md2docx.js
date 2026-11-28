#!/usr/bin/env node
// md2docx.js — 大师兄抄改：把报告 Markdown 转成 Word(.docx)
// 用法: node md2docx.js <input.md> [output.docx]
// 支持: #~#### 标题 / 表格 / - * 无序列表 / 1. 有序列表 / > 引用 / --- 分隔线 / ```代码块```
//       **加粗** `代码` *斜体* $行内公式$ 与 $$块级公式$$
// 公式: 用 LaTeX 书写，转成 Word 原生公式(OMML)，可双击编辑。
// 依赖: docx + jszip (npm) — 从技能根目录运行 npm ci --ignore-scripts 安装
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell,
  WidthType, BorderStyle, AlignmentType, ImageRun
} = require(path.join(__dirname, '..', 'node_modules', 'docx'));
const JSZip = require(path.join(__dirname, '..', 'node_modules', 'jszip'));
// latexToMath 把 LaTeX 解析成 OMML 组件树；我们自行序列化为原生 Word 公式 XML
const { latexToMath } = require(path.join(__dirname, '..', 'node_modules', 'docx', 'dist', 'math.cjs'));

const FONT = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', eastAsia: 'SimSun' };
const MONO = { ascii: 'Consolas', hAnsi: 'Consolas', eastAsia: 'SimSun' };
const MATH = { ascii: 'Cambria Math', hAnsi: 'Cambria Math', eastAsia: 'SimSun' };

// ---------- LaTeX -> 原生 OMML (Word 公式) ----------
function escXml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function escAttr(s) { return escXml(s).replace(/"/g, '&quot;'); }
function buildAttrs(a) { let o = ''; for (const k in a) o += ' ' + k + '="' + escAttr(a[k]) + '"'; return o; }

// OMML 对象 -> XML 字符串（对象形如 { "m:sSub": [ ... ] }）
// 说明：数组里可混合出现字符串(文本)、{tag:...}(子元素)、{_attr:{...}}(属性)。
function ommTag(tag, value) {
  if (Array.isArray(value)) {
    let inner = '', attrs = '';
    for (const ch of value) {
      if (typeof ch === 'string') inner += escXml(ch);
      else if (ch && typeof ch === 'object') {
        if (ch._attr && Object.keys(ch).length === 1) {
          attrs += buildAttrs(ch._attr);
        } else {
          let a = '', inn = '';
          for (const k in ch) {
            if (k === '_attr') a += buildAttrs(ch[k]);
            else inn += ommTag(k, ch[k]);
          }
          attrs += a; inner += inn;
        }
      }
    }
    return '<' + tag + attrs + '>' + inner + '</' + tag + '>';
  }
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length === 0) return '<' + tag + '/>';
    const attrs = value._attr ? buildAttrs(value._attr) : '';
    const childKeys = keys.filter((k) => k !== '_attr');
    if (childKeys.length === 0) return '<' + tag + attrs + '/>';
    let inner = '';
    for (const k of childKeys) inner += ommTag(k, value[k]);
    return '<' + tag + attrs + '>' + inner + '</' + tag + '>';
  }
  return '<' + tag + '/>';
}
function ommNode(node) { let out = ''; for (const tag in node) out += ommTag(tag, node[tag]); return out; }

const MATH_CTX = (function () {
  const ctx = { file: { DocumentRelationships: {} }, stack: [] };
  ctx.getContext = function () { return ctx; };
  return ctx;
})();

function latexToOMML(latex) {
  // latexToMath 会吞掉普通空格；先把它们转成中空格 \:，保证公式在 Word 里正常留白
  const processed = latex.replace(/(?<!\\) /g, '\\:');
  const comps = latexToMath(processed.trim());
  let inner = '';
  for (const c of comps) inner += ommNode(c.prepForXml(MATH_CTX));
  return '<m:oMath>' + inner + '</m:oMath>';
}

// 公式占位符：先生成原生 OMML，打包后在 document.xml 里替换占位 run
const mathStore = [];
let mathCount = 0;
function mathRun(latex, display) {
  let xml;
  try {
    xml = latexToOMML(latex);
  } catch (e) {
    return new TextRun({ text: latex, font: MATH, italics: true }); // 解析失败退回 Cambria Math 文本
  }
  if (display) {
    xml = '<m:oMathPara><m:oMathParaPr><m:jc m:val="center"/></m:oMathParaPr>' + xml + '</m:oMathPara>';
  }
  const marker = 'OMATHX' + (mathCount++) + 'X';
  mathStore.push({ marker: marker, xml: xml });
  return new TextRun({ text: marker });
}

function parseInline(text) {
  const runs = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\$\$[^$]+\$\$|\$[^$]+\$|\*[^*\n]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) runs.push(new TextRun({ text: text.slice(last, m.index), font: FONT }));
    const tok = m[0];
    if (tok.startsWith('**')) runs.push(new TextRun({ text: tok.slice(2, -2), font: FONT, bold: true }));
    else if (tok.startsWith('`')) runs.push(new TextRun({ text: tok.slice(1, -1), font: MONO }));
    else if (tok.startsWith('$$')) runs.push(mathRun(tok.slice(2, -2), true));
    else if (tok.startsWith('$')) runs.push(mathRun(tok.slice(1, -1), false));
    else runs.push(new TextRun({ text: tok.slice(1, -1), font: FONT, italics: true }));
    last = m.index + tok.length;
  }
  if (last < text.length) runs.push(new TextRun({ text: text.slice(last), font: FONT }));
  return runs.length ? runs : [new TextRun({ text: '', font: FONT })];
}

function para(text, opts = {}) {
  return new Paragraph({ children: parseInline(text), spacing: { after: 120, line: 300 }, ...opts });
}

function heading(text, level) {
  const sizes = { 1: 32, 2: 28, 3: 26, 4: 24 };
  return new Paragraph({
    children: [new TextRun({ text, font: FONT, bold: true, size: sizes[level] || 24 })],
    heading: level === 1 ? HeadingLevel.HEADING_1 : level === 2 ? HeadingLevel.HEADING_2 : level === 3 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_4,
    spacing: { before: 240, after: 120 }
  });
}

function mathBlock(text) {
  return new Paragraph({
    children: [mathRun(text, true)],
    alignment: AlignmentType.CENTER, spacing: { before: 120, after: 120 }
  });
}

function codeBlock(lines) {
  return lines.map(l => new Paragraph({
    children: [new TextRun({ text: l, font: MONO, size: 20 })],
    spacing: { after: 0, line: 260 }, indent: { left: 360 }
  }));
}

function image(imgPath, maxWidth = 640) {
  const data = fs.readFileSync(imgPath);
  const ext = path.extname(imgPath).toLowerCase();
  const type = ext === '.jpg' || ext === '.jpeg' ? 'jpg' : ext === '.gif' ? 'gif' : 'png';
  let w = 800, h = 600;
  if (type === 'png' && data.length > 24) { w = data.readUInt32BE(16); h = data.readUInt32BE(20); }
  const dw = Math.min(w, maxWidth);
  const dh = Math.round(dw * h / w);
  return new ImageRun({ type, data, transformation: { width: dw, height: dh } });
}

function cell(text, header) {
  const children = header
    ? [new TextRun({ text: text.replace(/\*\*/g, ''), font: FONT, bold: true })]
    : parseInline(text);
  return new TableCell({
    children: [new Paragraph({ children, spacing: { after: 40 } })],
    shading: header ? { fill: 'F2F2F2' } : undefined
  });
}

function isTableRow(line) { return /^\s*\|.*\|\s*$/.test(line); }
function isTableSep(line) { return /^\s*\|[\s:\-|]+\|\s*$/.test(line) && /-{2,}/.test(line); }
function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(s => s.trim());
}

function mdToChildren(md, baseDir) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line.trim())) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) { buf.push(lines[i]); i++; }
      i++; out.push(...codeBlock(buf)); continue;
    }
    if (/^\s*\$\$/.test(line)) {
      out.push(mathBlock(line.replace(/^\s*\$\$/, '').replace(/\$\$\s*$/, ''))); i++; continue;
    }
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const headerCells = splitRow(line);
      const body = []; i += 2;
      while (i < lines.length && isTableRow(lines[i])) { body.push(splitRow(lines[i])); i++; }
      out.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: {
          top: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
          left: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
          right: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
          insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: '000000' },
          insideVertical: { style: BorderStyle.SINGLE, size: 4, color: '000000' }
        },
        rows: [
          new TableRow({ children: headerCells.map(c => cell(c, true)), tableHeader: true }),
          ...body.map(r => new TableRow({ children: r.map(c => cell(c, false)) }))
        ]
      }));
      continue;
    }
    if (/^\s*---+\s*$/.test(line)) {
      out.push(new Paragraph({ children: [], border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: '999999' } }, spacing: { after: 120 } })); i++; continue;
    }
    if (/^#{1,4}\s+/.test(line)) {
      out.push(heading(line.replace(/^#{1,4}\s+/, ''), line.match(/^#{1,4}\s+/)[0].trim().length)); i++; continue;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      out.push(new Paragraph({ children: parseInline(line.replace(/^\s*[-*]\s+/, '')), bullet: { level: 0 }, spacing: { after: 80, line: 300 } })); i++; continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      out.push(para(line.replace(/^\s*/, ''), { indent: { left: 360 } })); i++; continue;
    }
    if (/^\s*>\s?/.test(line)) {
      out.push(para(line.replace(/^\s*>\s?/, ''), { indent: { left: 360 } })); i++; continue;
    }
    if (/^\s*$/.test(line)) { i++; continue; }
    const img = line.match(/^!\[[^\]]*\]\(([^)\s]+)\)\s*$/);
    if (img) {
      const p = path.resolve(baseDir, img[1]);
      if (fs.existsSync(p)) {
        out.push(new Paragraph({ children: [image(p)], alignment: AlignmentType.CENTER, spacing: { before: 120, after: 120 } }));
      } else {
        out.push(para('（图片缺失：' + img[1] + '）'));
      }
      i++; continue;
    }
    out.push(para(line)); i++;
  }
  return out;
}

// 把占位 run (<w:r>...</w:r>) 替换为原生 OMML 公式
function injectOMML(docXml) {
  for (const { marker, xml } of mathStore) {
    const re = new RegExp('<w:r>(?:(?!</w:r>)[\\s\\S])*?' + marker + '(?:(?!</w:r>)[\\s\\S])*?</w:r>', 'g');
    docXml = docXml.replace(re, () => xml);
  }
  return docXml;
}

async function main() {
  const args = process.argv.slice(2);
  if (!args[0]) { console.error('用法: node md2docx.js <input.md> [output.docx]'); process.exit(1); }
  const input = path.resolve(args[0]);
  const output = path.resolve(args[1] || input.replace(/\.md$/i, '') + '.docx');
  const md = fs.readFileSync(input, 'utf8');
  const title = md.split('\n').find(l => /^#\s+/.test(l))?.replace(/^#\s+/, '') || '报告';
  const doc = new Document({
    creator: '大师兄抄改', title,
    styles: { default: { document: { run: { font: FONT, size: 24 } } } },
    sections: [{ children: mdToChildren(md, path.dirname(input)) }]
  });
  const buf = await Packer.toBuffer(doc);
  if (mathStore.length) {
    const zip = await JSZip.loadAsync(buf);
    let docXml = await zip.file('word/document.xml').async('string');
    docXml = injectOMML(docXml);
    zip.file('word/document.xml', docXml);
    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    fs.writeFileSync(output, out);
    console.log('OK -> ' + output + ' (' + out.length + ' bytes, ' + mathStore.length + ' equations)');
  } else {
    fs.writeFileSync(output, buf);
    console.log('OK -> ' + output + ' (' + buf.length + ' bytes)');
  }
}

main();
