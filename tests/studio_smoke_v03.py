"""End-to-end regression tests for the two additional scholarly workflows."""

import argparse
import base64
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import os
from pathlib import Path
from queue import Queue
import re
import subprocess
import sys
import tempfile
import threading
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "software"
sys.path.insert(0, str(APP))
import scholar
import writing
from app import Projects


class Model(BaseHTTPRequestHandler):
    requests = []

    def do_POST(self):
        raw = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert self.headers["Authorization"] == "Bearer ephemeral-studio-test"
        self.requests.append(raw)
        user = raw["messages"][1]["content"]
        context = json.loads(user.split("材料 JSON\n", 1)[1])
        if "revised_text" in user:
            revised = context["source"].replace("It is worth noting that ", "")
            if raw["model"] == "changed-number":
                revised = revised.replace("0.12", "0.99")
            reply = {"revised_text": revised, "changes": [{"location": "段 1", "pattern": "套话", "before": "It is worth noting that", "after": "", "reason": "直接表达结果。"}],
                     "evidence_notes": ["显著性仍需核对统计依据。"], "voice_notes": "保留技术名词与限定。"}
        else:
            reply = {"text": "请核对研究问题、已提供的依据及尚待验证的主张。", "source_ids": []}
            if raw["model"] == "unknown-source":
                reply["source_ids"] = ["Sunknown"]
        body = json.dumps({"choices": [{"message": {"content": json.dumps(reply, ensure_ascii=False)}}]}, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path)
    parser.add_argument("--docs-out", type=Path, required=True)
    parser.add_argument("--live-crossref", action="store_true")
    args = parser.parse_args()
    args.docs_out.mkdir(parents=True, exist_ok=True)
    assertions = []
    with tempfile.TemporaryDirectory(prefix="v02 中文 ", dir=Path(__file__).parent) as temp:
        base = Path(temp)
        command = [str(args.exe.resolve())] if args.exe else [sys.executable, str(APP / "app.py")]
        process = subprocess.Popen(command + ["--no-browser", "--port", "0", "--data-dir", str(base / "projects")],
                                   env={**os.environ, "HARNESS_HOME": str(base / "home"), "PYTHONUTF8": "1"}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   text=True, encoding="utf-8", errors="replace")
        queue = Queue()
        def listen():
            for line in process.stdout:
                if match := re.search(r"http://127\.0\.0\.1:\d+", line):
                    queue.put(match.group())
        threading.Thread(target=listen, daemon=True).start()
        try:
            url = queue.get(timeout=45)
            html = urlopen(url).read().decode()
            token = re.search(r'<meta name="harness-token" content="([^"]+)"', html)[1]
            def api(path, data=None, expected=200):
                request = Request(url + path, data=None if data is None else json.dumps(data, ensure_ascii=False).encode(),
                                  headers={"Content-Type": "application/json", "X-Harness-Token": token})
                try:
                    response = urlopen(request, timeout=50)
                except HTTPError as error:
                    response = error
                with response:
                    content = response.read()
                    assert response.status == expected, (path, response.status, content[:600])
                    return json.loads(content) if response.headers.get_content_type() == "application/json" else content
            assert api("/api/status")["version"] == "0.3.0"
            assert api("/api/status")["storage"] == "memory"
            demo = api("/api/projects")["projects"][0]
            project = api(f"/api/projects/{demo['id']}")
            assert project["schema_version"] == 2 and project["studio"]["writing"]["source"] == ""
            prefix = f"/api/projects/{demo['id']}"
            def action(name, data=None, expected=200):
                return api(prefix + "/studio/" + name, {} if data is None else data, expected)
            assertions.append("新版采用内存会话，不读取旧目录")
            for asset in ("studio.js", "studio.css"):
                assert api("/static/" + asset)
            project = action("writing/example")
            original = project["studio"]["writing"]["source"]
            project = action("writing/audit")
            assert project["studio"]["writing"]["audit"]["paragraph_count"] == 2
            assert len(project["studio"]["writing"]["audit"]["findings"]) >= 2
            assertions.append("本地审查先于改写，含两段合成文稿和显著性线索")
            with ThreadingHTTPServer(("127.0.0.1", 0), Model) as mock:
                threading.Thread(target=mock.serve_forever, daemon=True).start()
                settings = {"endpoint": f"http://127.0.0.1:{mock.server_port}/v1", "model": "normal", "api_key": "ephemeral-studio-test"}
                project = action("writing/rewrite", {**settings, "model": "changed-number"})
                assert not project["studio"]["writing"]["validation"]["passed"]
                action("writing/accept", expected=400)
                assert project["studio"]["writing"]["source"] == original
                assertions.append("模型改动数值时保护检查失败且阻止采用")
                project = action("writing/rewrite", settings)
                assert project["studio"]["writing"]["validation"]["passed"]
                assert project["studio"]["writing"]["changes"]
                project = action("writing/accept")
                assert project["studio"]["writing"]["accepted_text"] and len(project["studio"]["writing"]["history"]) == 3
                action("research/save", {"question": "单调 p-y 的证据是否充分", "method": "独立算例验证", "inclusion": "含可定位的单调数据", "exclusion": "纯循环无单调数据"})
                action("research/protocol")
                action("research/import", {"name": "fixture.ris", "text": "TY  - JOUR\nTI  - Synthetic monotonic study\nAU  - Test, A\nPY  - 2024\nAB  - A monotonic numerical fixture.\nER  -\nTY  - JOUR\nTI  - Synthetic monotonic study\nER  -\nTY  - JOUR\nTI  - Synthetic cyclic study\nPY  - 2023\nER  -\n"})
                project = api(prefix)
                assert project["studio_status"]["prisma"]["unique"] == 2 and project["studio_status"]["prisma"]["duplicates"] == 1
                first, second = project["studio"]["research"]["sources"]
                action("research/screen", {"id": first["id"], "phase": "ft", "reviewer": "a", "decision": "include", "reason": "fixture"}, expected=400)
                for reviewer, decision in (("a", "include"), ("b", "exclude")):
                    action("research/screen", {"id": first["id"], "phase": "ta", "reviewer": reviewer, "decision": decision, "reason": "按规则核对"})
                assert api(prefix)["studio_status"]["prisma"]["ta_conflict"] == 1
                action("research/screen", {"id": first["id"], "phase": "ta", "reviewer": "adjudication", "decision": "include", "reason": "摘要包含单调数据"})
                for reviewer in ("a", "b"):
                    action("research/screen", {"id": first["id"], "phase": "ft", "reviewer": reviewer, "decision": "include", "reason": "原文已核对", "locator": "fixture.pdf p.2 表1"})
                    action("research/screen", {"id": second["id"], "phase": "ta", "reviewer": reviewer, "decision": "exclude", "reason": "E1 只含循环"})
                project = api(prefix)
                counts = project["studio_status"]["prisma"]
                assert counts["included"] == 1 and counts["ta_excluded"] == 1 and counts["duplicates"] == 1
                assertions.append("RIS 导入去重、双人分歧、裁决与全文决定产生一致的 PRISMA 计数")
                action("job", {**settings, "family": "research", "mode": "socratic"})
                last = Model.requests[-1]["messages"][1]["content"]
                assert "一个关键开放问题" in last and "source_ids" in last
                before = api(prefix)["studio"]["research"]["draft"]
                action("job", {**settings, "model": "unknown-source", "family": "draft", "mode": "abstract-only"}, expected=400)
                assert api(prefix)["studio"]["research"]["draft"] == before
                assertions.append("研究模式按任务路由，未提供来源 ID 被拒绝且原草稿保留")
                action("peer/save", {"manuscript": original, "feedback": "请核对表 2 的来源。", "disclosure": "使用本工作台进行文字编辑，作者核对数值。",
                                     "revisions": [{"id": "R1", "comment": "表2来源", "action": "补材料定位", "evidence": "p.2 表2", "status": "addressed"}]})
                action("job", {**settings, "family": "peer", "mode": "re-review"})
                assert "逐条验收" in Model.requests[-1]["messages"][1]["content"]
                for family, modes in scholar.MODES.items():
                    for mode in modes:
                        action("job", {**settings, "family": family, "mode": mode})
                project = action("peer/calibration", {"text": "expected,observed\n1,1\n1,0\n0,0\n0,1\n"})
                assert project["studio"]["peer"]["calibration"]["fnr"] == .5
                assert project["studio"]["peer"]["calibration"]["fpr"] == .5
                assert "expected,observed" not in Model.requests[-1]["messages"][1]["content"]
                assertions.append("24 个模型模式可调用，gold set 独立统计未送入评审模型")
                action("pipeline/confirm", {"stage": "research", "note": "人工核对 RQ 与两个合成来源"})
                assert api(prefix)["studio_status"]["stages"][0]["state"] == "confirmed"
                action("research/save", {"method": "更新方法，保留原来源"})
                assert api(prefix)["studio_status"]["stages"][0]["state"] == "stale"
                assertions.append("再审使用修订矩阵，相关材料变化使阶段确认过期")
                for kind in ("writing", "research", "peer", "process"):
                    data = api(prefix + "/export/" + kind)
                    with ZipFile(BytesIO(data)) as archive:
                        assert archive.testzip() is None and archive.read("word/document.xml")
                    (args.docs_out / (kind + ".docx")).write_bytes(data)
                for kind in ("literature", "included-ris", "bibliography?style=ieee"):
                    assert api(prefix + "/export/" + kind)
                assert api(prefix + "/export/prisma")["counts"]["included"] == 1
                assertions.append("四份新 Word 报告、筛选 CSV、RIS、书目与 PRISMA 导出")
                assert not (base / "projects").exists()
                assert "ephemeral-studio-test" not in json.dumps(api(prefix))
                mock.shutdown()
            # The profile change invalidates decisions while archiving old protocol evidence.
            project = action("research/save", {"inclusion": "更新纳入规则"})
            assert not project["studio"]["research"]["protocol_confirmed"] and project["studio"]["research"]["screening_history"]
            action("research/screen", {"id": first["id"], "phase": "ta", "reviewer": "a", "decision": "include", "reason": "x"}, expected=400)
            project = action("research/update", {"id": first["id"], "year": "2025"})
            assert next(s for s in project["studio"]["research"]["sources"] if s["id"] == first["id"])["year"] == "2025"
            assert project["studio"]["research"]["corrections"]
            assertions.append("协议变更归档旧决定，文献元数据可编辑并保留旧记录")
            if args.live_crossref:
                project = action("research/search", {"query": "Winkler foundation finite element"})
                assert project["studio"]["research"]["search_results"]
                record = project["studio"]["research"]["search_results"][0]
                project = action("research/import", {"record": record, "name": "Crossref 测试选入"})
                source = next(s for s in project["studio"]["research"]["sources"] if s["doi"] == record["doi"])
                project = action("research/verify", {"id": source["id"]})
                source = next(s for s in project["studio"]["research"]["sources"] if s["id"] == source["id"])
                assert source["verification"]["status"] == "metadata_match"
                assertions.append("真实 Crossref 检索及选入 DOI 的元数据比对")
            # Verify citation, equation and paragraph conservation separately from mocked generations.
            base_writing = writing.defaults() | {"source": "A value 1 [3] follows $p=k y$.\n\nA result may indicate X.", "terms": "result"}
            for changed in ("A value 1 follows $p=k y$.\n\nA result may indicate X.",
                            "A value 1 [3] follows $p=2k y$.\n\nA result may indicate X.",
                            "A value 1 [3] follows $p=k y$. A result may indicate X."):
                assert not writing.preservation(base_writing | {"revised": changed})["passed"]
            assertions.append("删除引文、改公式和改变段落数量均被保护检查识别")
            api("/api/shutdown", {})
            assert process.wait(timeout=12) == 0
        finally:
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=12)
    (args.docs_out.parent / "studio-test-results.json").write_text(json.dumps({"passed": assertions, "count": len(assertions)}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Passed {len(assertions)} integration scenarios")


if __name__ == "__main__":
    main()
