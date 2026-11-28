"""Verify the dependencies inside the isolated Windows executable payload."""

import argparse
from io import BytesIO
import json
from pathlib import Path
import ssl
import sys
import urllib.request

import docx
from lxml import etree
from PIL import Image
from pypdf import PdfReader, PdfWriter


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--data-dir", type=Path, required=True)
    options = parser.parse_args()
    options.data_dir.mkdir(parents=True, exist_ok=True)

    report = docx.Document()
    report.add_paragraph("学术 Harness 运行时通过")
    report_path = options.data_dir / "报告.docx"
    report.save(report_path)
    assert docx.Document(report_path).paragraphs[0].text == "学术 Harness 运行时通过"

    stream = BytesIO()
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=250)
    writer.write(stream)
    assert len(PdfReader(stream).pages) == 1
    assert etree.fromstring(b"<test/>").tag == "test"

    image = Image.new("RGB", (240, 120), "white")
    image_path = options.data_dir / "曲线.png"
    image.save(image_path)
    with Image.open(image_path) as reopened:
        assert reopened.size == (240, 120)

    result = {
        "python": sys.executable,
        "docx": str(report_path),
        "ssl": ssl.OPENSSL_VERSION,
        "png": str(image_path),
        "port": options.port,
        "no_browser": options.no_browser,
    }
    (options.data_dir / "probe.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
