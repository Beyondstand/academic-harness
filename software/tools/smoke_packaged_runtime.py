"""Test the extracted application with its own interpreter, without real sockets."""

import argparse
import base64
import hashlib
import http.client
from io import BytesIO
import json
from pathlib import Path
import re
from types import SimpleNamespace
import zipfile

from app import RequestHandler, Projects


class MemorySocket:
    def __init__(self, data):
        self.incoming = BytesIO(data)
        self.outgoing = BytesIO()

    def makefile(self, mode, *_):
        return self.incoming if mode == "rb" else self.outgoing

    def sendall(self, payload):
        self.outgoing.write(payload)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    options = parser.parse_args()
    projects = Projects(options.data_dir)
    host = "localhost:49152"
    server = SimpleNamespace(projects=projects, hosts={host}, origins={"http://" + host})
    token = ""

    def request(path, data=None, expected_status=200):
        method = "GET" if data is None else "POST"
        body = b"" if data is None else json.dumps(data).encode("utf-8")
        headers = (
            f"{method} {path} HTTP/1.1\r\nHost: {host}\r\n"
            f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n"
            f"X-Harness-Token: {token}\r\nConnection: close\r\n\r\n"
        ).encode("ascii")
        memory = MemorySocket(headers + body)
        RequestHandler(memory, ("127.0.0.1", 49151), server)
        response = http.client.HTTPResponse(SimpleNamespace(makefile=lambda *_: BytesIO(memory.outgoing.getvalue())))
        response.begin()
        payload = response.read()
        assert response.status == expected_status, (response.status, payload)
        return json.loads(payload) if response.headers.get_content_type() == "application/json" else payload

    ui = request("/").decode("utf-8")
    assert b"fetch(" in request("/static/app.js")
    assert request("/static/styles.css")
    request("/api/projects", {"kind": "custom"}, expected_status=403)
    token = re.search(r'name="harness-token" content="([^"]+)"', ui)[1]
    status = request("/api/status")
    assert Path(status["data_dir"]) == options.data_dir
    project_path = "/api/projects/" + request("/api/projects")["projects"][0]["id"]
    sample = request(project_path)
    assert sample["kind"] == "demo" and sample["stage"] == 1
    assert len(sample["documents"]) == 3
    demo_material = next(item for item in sample["documents"] if item["name"] == "T01.pdf")
    pdf = request(f"{project_path}/documents/{demo_material['id']}/download")
    assert pdf.startswith(b"%PDF-") and hashlib.sha256(pdf).hexdigest() == demo_material["sha256"]
    assert request(project_path + "/assessment", sample["assessment"])["stage"] == 2
    assert request(project_path + "/model", sample["model"])["stage"] == 3
    result = request(project_path + "/run", {})
    assert result["stage"] == 4
    assert abs(result["run"]["alpha"] - 0.5) <= 1e-7
    assert all(check["passed"] for check in result["run"]["checks"])
    request(project_path + "/review", result["review"])
    for kind, filename in (("assessment", "拆解报告.docx"), ("final", "验证报告.docx")):
        document = request(project_path + "/export/" + kind)
        with zipfile.ZipFile(BytesIO(document)) as archive:
            assert "word/document.xml" in archive.namelist() and archive.testzip() is None
            if kind == "final":
                assert any(name.startswith("word/media/") for name in archive.namelist())
        (options.output_dir / filename).write_bytes(document)
    (options.output_dir / "数值结果.csv").write_bytes(request(project_path + "/export/results"))
    project = request("/api/projects", {"kind": "custom", "title": "新论文验证"})
    material_bytes = "测试模型的单位是 kN/m。".encode("utf-8")
    project = request(f"/api/projects/{project['id']}/documents", {
        "name": "研究材料.txt", "content_base64": base64.b64encode(material_bytes).decode("ascii"),
    })
    assert project["documents"][0]["sha256"] == hashlib.sha256(material_bytes).hexdigest()
    print(json.dumps({
        "mode": "bundled-runtime/in-memory-http",
        "version": status["version"],
        "alpha": result["run"]["alpha"],
        "numeric_checks": len(result["run"]["checks"]),
        "output_dir": str(options.output_dir),
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
