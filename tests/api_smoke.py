"""Exercise the packaged app or source app through the same local API."""

import argparse
import base64
import csv
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
from queue import Queue, Empty
import re
import subprocess
import sys
import tempfile
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "software"


class FakeModel(BaseHTTPRequestHandler):
    def do_POST(self):
        assert self.path == "/v1/chat/completions"
        assert self.headers["Authorization"] == "Bearer ephemeral-test-secret"
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert payload["model"] == "smoke"
        assert "自定义模型" in payload["messages"][1]["content"]
        assert "未保存的问题" in payload["messages"][1]["content"]
        data = json.dumps({"choices": [{"message": {"content": "先核对已知公式与留出点。"}}]}, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path)
    parser.add_argument("--docs-out", type=Path)
    args = parser.parse_args()
    snapshot = []
    with tempfile.TemporaryDirectory(prefix="app 中文 ", dir=Path(__file__).parent) as temporary:
        base = Path(temporary)
        command = [str(args.exe.resolve())] if args.exe else [sys.executable, str(SOURCE / "app.py")]
        env = {**os.environ, "HARNESS_HOME": str(base / "home"), "PYTHONUTF8": "1"}
        process = subprocess.Popen(command + ["--no-browser", "--port", "0", "--data-dir", str(base / "projects")],
                                   env=env, text=True, encoding="utf-8", errors="replace", stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        ready = Queue()

        def collect_output():
            for line in process.stdout:
                snapshot.append(line)
                if match := re.search(r"http://127\.0\.0\.1:\d+", line):
                    ready.put(match[0])

        threading.Thread(target=collect_output, daemon=True).start()
        try:
            try:
                url = ready.get(timeout=45)
            except Empty as error:
                raise RuntimeError(f"App did not bind, exit={process.poll()}: {''.join(snapshot)}") from error
            if args.docs_out:
                args.docs_out.mkdir(parents=True, exist_ok=True)
            html = urlopen(url, timeout=10).read().decode()
            token = re.search(r'<meta name="harness-token" content="([^"]+)"', html)[1]
            assert "__HARNESS_TOKEN__" not in html

            def api(path, data=None, expect=200, authenticated=True):
                headers = {"Accept": "application/json"}
                if data is not None:
                    headers["Content-Type"] = "application/json"
                    if authenticated:
                        headers["X-Harness-Token"] = token
                body = json.dumps(data, ensure_ascii=False).encode() if data is not None else None
                try:
                    reply = urlopen(Request(url + path, data=body, headers=headers), timeout=40)
                except HTTPError as error:
                    reply = error
                with reply:
                    response = reply.read()
                    assert reply.status == expect, (path, reply.status, response[:500])
                    return json.loads(response) if reply.headers.get_content_type() == "application/json" else response

            assert api("/api/status")["version"] == "0.4.0"
            assert api("/api/projects", {}, expect=403, authenticated=False)["error"]
            demo_id = api("/api/projects")["projects"][0]["id"]
            prefix = f"/api/projects/{demo_id}"
            demo = api(prefix)
            paper = next(d for d in demo["documents"] if d["name"] == "T01.pdf")
            assert "反力" in paper["pages"][0]["text"]
            assert api(prefix + f"/documents/{paper['id']}/download").startswith(b"%PDF")
            assert api(prefix + "/run", {}, expect=400)["error"]
            assert api(prefix + "/assessment", demo["assessment"])["stage"] == 2
            assert api(prefix + "/model", demo["model"])["stage"] == 3
            demo = api(prefix + "/run", {})
            run = demo["run"]
            assert demo["stage"] == 4 and abs(run["alpha"] - .5) < 1e-7
            assert run["metrics"]["baseline_anchors"] == 9 and run["metrics"]["holdout_count"] == 7
            assert all(item["passed"] for item in run["checks"])
            assert len(run["frozen_sha256"]) == 64
            assert api(prefix + "/review", demo["review"])["stage"] == 4
            for report in ("assessment", "final"):
                data = api(prefix + f"/export/{report}")
                with ZipFile(BytesIO(data)) as archive:
                    assert archive.testzip() is None
                    xml = archive.read("word/document.xml").decode()
                    assert "材料出处" in xml
                    if report == "final":
                        assert "SHA-256" in xml and "基准锚点对照" in xml
                        assert any(item.startswith("word/media/") for item in archive.namelist())
                if args.docs_out:
                    (args.docs_out / f"{report}.docx").write_bytes(data)
            export = api(prefix + "/export/results").decode("utf-8-sig")
            assert len(list(csv.DictReader(StringIO(export)))) == 19

            custom = api("/api/projects", {"kind": "custom", "title": "自定义模型"})
            scope = f"/api/projects/{custom['id']}"
            content = base64.b64encode("资料证据位于这一段。".encode()).decode()
            custom = api(scope + "/documents", {"name": "附件.txt", "content_base64": content})
            assert custom["documents"][0]["pages"][0]["text"] == "资料证据位于这一段。"
            with ThreadingHTTPServer(("127.0.0.1", 0), FakeModel) as mock:
                threading.Thread(target=mock.serve_forever, daemon=True).start()
                draft = api(scope + "/assist", {
                    "endpoint": f"http://127.0.0.1:{mock.server_address[1]}/v1",
                    "model": "smoke", "api_key": "ephemeral-test-secret", "task": "assessment",
                    "context": {"question": "未保存的问题"},
                })
                mock.shutdown()
                assert draft["ai_draft"] == "先核对已知公式与留出点。" and draft["assessment"]["question"] == ""
                assert "ephemeral-test-secret" not in json.dumps(api(scope)) and not (base / "projects").exists()
            api(scope + "/assessment", {"question": "解析反力", "direction": "采用单参数改进"})
            settings = {
                "baseline": "2*x", "modified": "(2 + alpha)*x", "alpha_min": 0, "alpha_max": 2, "tolerance": 1e-6,
                "anchors": "x,d,p\n0,1,0\n1,1,2", "training": "x,d,p\n2,1,5\n4,1,10", "holdout": "x,d,p\n3,1,7.5\n5,1,12.5",
            }
            api(scope + "/model", {**settings, "modified": "open('x')"}, expect=400)
            api(scope + "/model", {**settings, "holdout": settings["training"]}, expect=400)
            api(scope + "/model", settings)
            custom = api(scope + "/run", {})
            assert abs(custom["run"]["alpha"] - .5) < 1e-7
            api(scope + "/model", {**settings, "tolerance": 1e-7})
            assert api(scope)["run"] is None
            api("/api/shutdown", {})
            assert process.wait(timeout=15) == 0

            assert not (base / "projects").exists()
            print("Passed demo, custom, validation, material import, API token, model mock, memory-only storage, Word/CSV, shutdown.")
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)
            if process.returncode:
                print("".join(snapshot), file=sys.stderr)


if __name__ == "__main__":
    main()

