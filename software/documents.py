"""Read research materials and export human-readable evidence records."""

from __future__ import annotations

from collections import defaultdict
import csv
from io import BytesIO, StringIO
from pathlib import PurePath
import re
from zipfile import BadZipFile, ZipFile

from docx import Document
from docx.enum.style import WD_STYLE_TYPE
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from PIL import Image, ImageDraw, ImageFont
from pypdf import PdfReader


MAX_FILE = 12 * 1024 * 1024
MAX_PREVIEW_PAGES = 24
MAX_EXCERPT = 3500
FILE_TYPES = {".pdf", ".docx", ".txt", ".md", ".csv", ".tsv", ".json"}
ILLEGAL_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")


def clean(text: str) -> str:
    return ILLEGAL_XML.sub("", text)


def import_material(name: str, content: bytes) -> dict:
    name = clean(name.replace("\\", "/").split("/")[-1]).strip()
    suffix = PurePath(name).suffix.lower()
    if not name or len(name) > 200 or suffix not in FILE_TYPES:
        raise ValueError("请选择 PDF、DOCX、TXT、Markdown、CSV、TSV 或 JSON 文件。")
    if not content or len(content) > MAX_FILE:
        raise ValueError("文件应非空且不超过 12 MB。")

    warning = ""
    if suffix == ".pdf":
        try:
            pdf = PdfReader(BytesIO(content))
            if pdf.is_encrypted:
                raise ValueError("请先解锁 PDF 再导入。")
            count = len(pdf.pages)
        except ValueError:
            raise
        except Exception as error:
            raise ValueError("无法读取该 PDF，请确认文件完整。") from error
        pages = []
        for index in range(min(count, MAX_PREVIEW_PAGES)):
            try:
                text = pdf.pages[index].extract_text() or ""
            except Exception:
                text = ""
            pages.append({"page": index + 1, "text": clean(text[:MAX_EXCERPT])})
        if not any(page["text"].strip() for page in pages):
            warning = "预览页没有可提取文字。可另附可读文本或手动填写关键公式。"
        elif count > MAX_PREVIEW_PAGES:
            warning = f"预览提取前 {MAX_PREVIEW_PAGES} 页，原文件已更新至本次会话。"
    else:
        has_math = False
        if suffix == ".docx":
            try:
                with ZipFile(BytesIO(content)) as archive:
                    if sum(info.file_size for info in archive.infolist()) > 48 * 1024 * 1024:
                        raise ValueError("DOCX 解压后体积超过限制。")
                doc = Document(BytesIO(content))
                text = "\n".join(p.text for p in doc.paragraphs)
                text += "\n" + "\n".join(" | ".join(c.text for c in row.cells) for table in doc.tables for row in table.rows)
                has_math = bool(doc.element.xpath(".//m:oMath"))
            except (BadZipFile, KeyError) as error:
                raise ValueError("无法读取该 DOCX，请确认文件完整。") from error
        else:
            try:
                text = content.decode("utf-8-sig")
            except UnicodeDecodeError:
                try:
                    text = content.decode("gb18030")
                except UnicodeDecodeError as error:
                    raise ValueError("无法识别文本编码，请另存为 UTF-8 后导入。") from error
        if len(text) > MAX_EXCERPT:
            warning = "当前显示文本摘录，原文件已更新至本次会话。"
        if has_math:
            warning += "文字摘录省略了 Word 原生公式，请对照原文填写。"
        count, pages = 1, [{"page": 1, "text": clean(text[:MAX_EXCERPT])}]
    return {"name": name, "page_count": count, "pages": pages, "warning": warning}


def fmt(value) -> str:
    return format(value, ".8g") if isinstance(value, float) else str(value)


def manuscript_text(name: str, content: bytes) -> dict:
    suffix = PurePath(name).suffix.lower()
    warning = ""
    if suffix == ".docx":
        doc = Document(BytesIO(content))
        text = "\n\n".join(p.text for p in doc.paragraphs if p.text.strip())
        tables = [" | ".join(c.text for c in row.cells) for table in doc.tables for row in table.rows]
        if tables:
            text += "\n\n" + "\n\n".join(tables)
        if doc.element.xpath(".//m:oMath"):
            warning = "已导入文字。原生 Word 公式请对照原文件补入，再进行改写。"
    elif suffix == ".pdf":
        pdf = PdfReader(BytesIO(content))
        if len(pdf.pages) > 100:
            raise ValueError("请按章节提供最多 100 页的文稿。")
        text = "\n\n".join(p.extract_text() or "" for p in pdf.pages)
        warning = "已导入 PDF 文字。请核对段落、栏序和公式后改写。"
    elif suffix in {".txt", ".md"}:
        try:
            text = content.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = content.decode("gb18030")
    else:
        raise ValueError("写作文稿支持 TXT、Markdown、PDF 或 DOCX。")
    if not text.strip() or len(text) > 60000:
        raise ValueError("文稿需包含可读取文字且不超过 60,000 字符，请分章节处理。")
    return {"text": clean(text), "warning": warning}


def add_text(doc, text: str):
    for line in clean(text).splitlines() or [""]:
        doc.add_paragraph(line)


def add_table(doc, headers, rows):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = "Light Shading Accent 1"
    for cell, text in zip(table.rows[0].cells, headers):
        cell.text = text
    from docx.oxml import OxmlElement
    table.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
    for row in rows:
        for cell, value in zip(table.add_row().cells, row):
            cell.text = clean(fmt(value))


def response_plot(series) -> BytesIO | None:
    if not series:
        return None
    xs = [item["x"] for item in series]
    ys = [item[key] for item in series for key in ("baseline", "modified", "expected")]
    def scale(values):
        first, last = min(values), max(values)
        magnitude = max(abs(first), abs(last), 1)
        lower, upper = first / magnitude, last / magnitude
        span = upper - lower
        return (
            lambda value: (value / magnitude - lower) / span if span else 0.5,
            lambda fraction: first * (1 - fraction) + last * fraction,
            bool(span),
        )

    project_x, tick_x, varied_x = scale(xs)
    project_y, tick_y, varied_y = scale(ys)
    width, height = 900, 400
    pad, right, top, bottom = 104, width - 42, 62, height - 57
    image = Image.new("RGB", (width, height), "white")
    draw = ImageDraw.Draw(image)
    try:
        text = ImageFont.truetype("arial.ttf", 17)
    except OSError:
        text = ImageFont.load_default()

    def location(x, y):
        return (pad + project_x(x) * (right - pad), bottom - project_y(y) * (bottom - top))

    for index in range(6):
        fraction = index / 5
        x, y = pad + fraction * (right - pad), bottom - fraction * (bottom - top)
        draw.line((pad, y, right, y), fill="#e1e8ed")
        draw.line((x, top, x, bottom), fill="#e1e8ed")
        if varied_y:
            draw.text((pad - 12, y), f"{tick_y(fraction):.4g}", font=text, fill="#405264", anchor="rm")
        if varied_x:
            draw.text((x, bottom + 16), f"{tick_x(fraction):.4g}", font=text, fill="#405264", anchor="mm")
    if not varied_y:
        draw.text((pad - 12, (top + bottom) / 2), f"{tick_y(0):.4g}", font=text, fill="#405264", anchor="rm")
    if not varied_x:
        draw.text(((pad + right) / 2, bottom + 16), f"{tick_x(0):.4g}", font=text, fill="#405264", anchor="mm")

    groups = defaultdict(list)
    for item in series:
        groups[item["d"]].append(item)
    for index, (key, label, ink) in enumerate((
        ("baseline", "Baseline", "#617487"), ("modified", "Modified", "#007f78"), ("expected", "Reference", "#b56f25"),
    )):
        legend_x = pad + index * 182
        draw.line((legend_x, 29, legend_x + 22, 29), fill=ink, width=4)
        draw.text((legend_x + 31, 29), label, font=text, fill="#1d3040", anchor="lm")
        for rows in groups.values():
            points = [location(row["x"], row[key]) for row in sorted(rows, key=lambda row: row["x"])]
            if key != "expected" and len(points) > 1:
                draw.line(points, fill=ink, width=3)
            for x, y in points:
                radius = 5 if key == "expected" else 3
                draw.ellipse((x-radius, y-radius, x+radius, y+radius), outline=ink, width=2)
    draw.text((right, bottom + 29), "x", font=text, fill="#1d3040")
    draw.text((pad - 8, top - 25), "p", font=text, fill="#1d3040")
    output = BytesIO()
    image.save(output, format="PNG")
    output.seek(0)
    return output


def report_document(title, subtitle):
    doc = Document()
    doc.core_properties.title = title
    page = doc.sections[0]
    page.top_margin = page.bottom_margin = Cm(2.1)
    page.left_margin = page.right_margin = Cm(2.25)
    for style in doc.styles:
        if style.type in (WD_STYLE_TYPE.PARAGRAPH, WD_STYLE_TYPE.CHARACTER):
            style.font.name = "Calibri"
            style.element.get_or_add_rPr().rFonts.set(qn("w:eastAsia"), "Microsoft YaHei")
    for name, size, ink in (("Normal", 10.5, "26343C"), ("Title", 26, "000000"), ("Heading 1", 15, "135C52"), ("Heading 2", 12, "26343C")):
        style = doc.styles[name]
        style.font.size = Pt(size)
        style.font.color.rgb = RGBColor.from_string(ink)
    style = doc.styles["Title"]
    for border in style.element.xpath(".//w:pBdr"):
        border.getparent().remove(border)
    doc.add_paragraph(doc.core_properties.title, "Title")
    doc.add_paragraph(clean(subtitle), "Subtitle")
    return doc


def render_report(project: dict, kind: str) -> bytes:
    final = kind == "final"
    run = project["run"]
    if final and not run:
        raise ValueError("请先运行数值验收。")
    doc = report_document("研究验证报告" if final else "研究拆解报告", project["title"])
    intro = "本报告记录研究选题、已有工作、改进方向及所附材料。" if not final else "本报告汇总模型重建、参数标定、留出验证与证据审查。"
    if project["kind"] == "demo":
        intro += "本项目使用合成算例。"
    doc.add_paragraph(intro)

    assessment = project["assessment"]
    doc.add_heading("研究问题与选题判断", level=1)
    for key, heading in (("question", "研究问题"), ("prior", "已有工作"), ("notes", "比较与证据缺口"), ("direction", "选定方向")):
        if assessment[key]:
            doc.add_heading(heading, level=2)
            add_text(doc, assessment[key])
    if project["documents"]:
        doc.add_heading("材料出处", level=1)
        for material in project["documents"]:
            p = doc.add_paragraph(clean(material["name"]))
            p.add_run(f"  ·  {material['page_count']} 页或段落预览").italic = True
            doc.add_paragraph(f"SHA-256 {material['sha256']}")

    if final:
        doc.add_heading("模型与参数", level=1)
        model = project["model"]
        for label, value in (("基准公式", model["baseline"]), ("改进公式", model["modified"]), ("标定参数 α", fmt(run["alpha"])), ("绝对误差容差", fmt(model["tolerance"])), ("冻结 SHA-256", run["frozen_sha256"])):
            doc.add_paragraph(label).add_run("  " + clean(value))

        doc.add_heading("验收结果", level=1)
        add_table(doc, ("检查项", "结果", "证据"), ((c["name"], "通过" if c["passed"] else "未通过", c["detail"]) for c in run["checks"]))
        metrics = run["metrics"]
        doc.add_paragraph(f"留出集 RMSE 由 {fmt(metrics['holdout_baseline_rmse'])} 变为 {fmt(metrics['holdout_modified_rmse'])}。误差单位随输入 p。")
        anchors = run["rows"]["anchors"]
        doc.add_heading("基准锚点对照", level=2)
        add_table(doc, ("x", "d", "参考 p", "基准 p", "绝对误差"),
                  ((r["x"], r["d"], r["p"], r["baseline"], r["baseline_error"]) for r in anchors[:20]))
        if len(anchors) > 20:
            doc.add_paragraph(f"此处列出前 20 个锚点，数值结果 CSV 包含全部 {len(anchors)} 个锚点。")
        chart = response_plot(run["series"])
        if chart:
            doc.add_picture(chart, width=Cm(15.5))
            doc.add_paragraph("留出集计算值与参考值。相同 d 的点以线连接。", "Caption")

        doc.add_heading("写作证据与边界", level=1)
        claims = [line.split("|") for line in project["review"]["claims"].splitlines() if line.strip()]
        structured = [tuple(part.strip() for part in item) for item in claims if len(item) == 3]
        if structured:
            add_table(doc, ("主张", "证据", "状态"), structured)
        for line in claims:
            if len(line) != 3:
                add_text(doc, "|".join(line))
        if project["review"]["summary"]:
            add_text(doc, project["review"]["summary"])
        if not claims and not project["review"]["summary"]:
            doc.add_paragraph("当前尚未填写人工审查结论。")
    output = BytesIO()
    doc.save(output)
    return output.getvalue()


def results_csv(project: dict) -> bytes:
    if not project["run"]:
        raise ValueError("请先运行数值验收。")
    stream = StringIO(newline="")
    writer = csv.writer(stream)
    fields = ("x", "d", "p", "baseline", "modified", "baseline_error", "modified_error")
    writer.writerow(("dataset", *fields))
    for dataset in ("anchors", "training", "holdout"):
        for row in project["run"]["rows"][dataset]:
            writer.writerow((dataset, *(row.get(field, "") for field in fields)))
    return stream.getvalue().encode("utf-8-sig")
