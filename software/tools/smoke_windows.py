"""Exercise the packaged application against a fresh isolated local workspace."""

import argparse
from io import BytesIO
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import tempfile
import threading
import urllib.request
import zipfile


def connect(process):
    lines = queue.Queue()

    def relay():
        for line in process.stdout:
            lines.put(line)
        lines.put(None)

    threading.Thread(target=relay, daemon=True).start()
    line = lines.get(timeout=30)
    if not line or not (match := re.search(r"http://127\.0\.0\.1:\d+", line)):
        raise ValueError(f"Application did not print its loopback URL: {line!r}")
    return match[0]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("executable", type=Path)
    parser.add_argument("--work-dir", type=Path, required=True)
    parser.add_argument("--offline", action="store_true", help="test the packaged interpreter without opening a client socket")
    options = parser.parse_args()
    options.work_dir.mkdir(parents=True, exist_ok=True)
    home = Path(tempfile.mkdtemp(prefix="packaged-smoke-", dir=options.work_dir)).resolve()
    data = home / "科研 项目"
    environment = {**os.environ, "HARNESS_HOME": str(home), "PYTHONHOME": str(home / "no-system-python")}
    launcher = options.executable.resolve()
    settings = {
        "stdout": subprocess.PIPE,
        "encoding": "utf-8",
        "env": environment,
        "cwd": home,
        "creationflags": subprocess.CREATE_NO_WINDOW,
    }
    if options.offline:
        # Let the packaged entry point initialize and exit on its own. The cached
        # interpreter can exercise the same HTTP handlers using in-memory requests.
        boot = subprocess.run([str(launcher), "--help"], stderr=subprocess.PIPE, **settings, check=True)
        assert "--no-browser" in boot.stdout
        python = next((home / "runtime").glob("*/python/python.exe"))
        test = Path(__file__).resolve().with_name("smoke_packaged_runtime.py")
        subprocess.run(
            [str(python), "-B", "-X", "utf8", str(test), "--data-dir", str(data), "--output-dir", str(home)],
            env=environment, cwd=home, check=True,
        )
        return

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with (home / "stderr.log").open("wb") as stderr:
        process = subprocess.Popen([str(launcher), "--no-browser", "--port", "0", "--data-dir", str(data)], stderr=stderr, **settings)
        access = {}

        def request(path, body=None):
            content = None if body is None else json.dumps(body).encode("utf-8")
            with opener.open(urllib.request.Request(
                access["url"] + path,
                data=content,
                headers={"Content-Type": "application/json", "X-Harness-Token": access.get("token", "")},
            ), timeout=20) as response:
                data_bytes = response.read()
                if response.headers.get_content_type() == "application/json":
                    return json.loads(data_bytes)
                return data_bytes

        try:
            access["url"] = connect(process)
            page = request("/").decode("utf-8")
            access["token"] = re.search(r'name="harness-token" content="([^"]+)"', page)[1]
            status = request("/api/status")
            assert Path(status["data_dir"]) == data
            listing = request("/api/projects")["projects"]
            project_path = "/api/projects/" + listing[0]["id"]
            project = request(project_path)
            assert project["kind"] == "demo" and project["stage"] == 1
            assert any(document["name"] == "T01.pdf" for document in project["documents"])
            assert request(project_path + "/assessment", project["assessment"])["stage"] == 2
            assert request(project_path + "/model", project["model"])["stage"] == 3
            result = request(project_path + "/run", {})
            assert result["stage"] == 4
            assert abs(result["run"]["alpha"] - 0.5) <= 1e-7
            assert all(check["passed"] for check in result["run"]["checks"])
            request(project_path + "/review", result["review"])

            for kind, filename in (("assessment", "拆解报告.docx"), ("final", "验证报告.docx")):
                document_bytes = request(project_path + "/export/" + kind)
                with zipfile.ZipFile(BytesIO(document_bytes)) as archive:
                    assert "word/document.xml" in archive.namelist()
                    assert archive.testzip() is None
                    if kind == "final":
                        assert any(name.startswith("word/media/") for name in archive.namelist())
                (home / filename).write_bytes(document_bytes)
            (home / "数值结果.csv").write_bytes(request(project_path + "/export/results"))
            assert request("/api/shutdown", {}) == {"closed": True}
            assert process.wait(timeout=15) == 0
            print(json.dumps({"home": str(home), "url": access["url"], "version": status["version"], "alpha": result["run"]["alpha"], "checks": len(result["run"]["checks"])}, ensure_ascii=False))
        finally:
            if process.poll() is None:
                if "token" in access:
                    try:
                        request("/api/shutdown", {})
                        process.wait(timeout=5)
                    except (OSError, subprocess.TimeoutExpired):
                        pass
                if process.poll() is None:
                    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, check=False)


if __name__ == "__main__":
    main()
