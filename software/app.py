"""Start the local academic research workbench."""

from __future__ import annotations

import argparse
import base64
import binascii
from copy import deepcopy
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import hashlib
import json
import logging
from pathlib import Path
import re
import secrets
import threading
import time
from urllib.parse import quote, urlsplit
import uuid
import webbrowser

from engine import demo_project_fields, run_model, validate_model
from documents import import_material, render_report, results_csv
from model_assist import ask_model
import scholar
import paper_flow
from paper_source import intake as intake_paper


VERSION = "0.6.0"
APP_ROOT = Path(__file__).resolve().parent
MAX_BODY = 36 * 1024 * 1024
ID = re.compile(r"[a-f0-9]{32}\Z")
TOKEN = secrets.token_urlsafe(32)
ASSESSMENT_KEYS = ("question", "prior", "notes", "direction")
REVIEW_KEYS = ("claims", "summary")
ASSETS = {"app.js": "text/javascript; charset=utf-8", "styles.css": "text/css; charset=utf-8",
          "studio.js": "text/javascript; charset=utf-8", "studio.css": "text/css; charset=utf-8",
          "theme.css": "text/css; charset=utf-8", "reader.js": "text/javascript; charset=utf-8",
          "reader.css": "text/css; charset=utf-8", "reader-tools.js": "text/javascript; charset=utf-8",
          "compute-client.js": "text/javascript; charset=utf-8", "paper.js": "text/javascript; charset=utf-8",
          "paper.css": "text/css; charset=utf-8"}
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def timestamp() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def entered_fields(data: dict, keys: tuple[str, ...]) -> dict:
    result = {}
    for key in keys:
        value = data.get(key, "")
        if not isinstance(value, str) or len(value) > 24_000:
            raise ValueError("文本字段格式无效或超过 24,000 字符。")
        result[key] = value.strip()
    return result


class Projects:
    def __init__(self, root: Path | None = None):
        # The legacy directory argument is accepted but never read or written.
        self.records = {}
        self.materials = {}
        self.lock = threading.RLock()
        self.session = secrets.token_urlsafe(24)
        self.last_seen = time.monotonic()
        self.create({"kind": "demo"})

    def clear(self, *, demo=False):
        with self.lock:
            self.records.clear()
            self.materials.clear()
            self.session = secrets.token_urlsafe(24)
            self.last_seen = time.monotonic()
            if demo:
                self.create({"kind": "demo"})

    def expire(self, now=None):
        with self.lock:
            if (time.monotonic() if now is None else now) - self.last_seen > 120:
                self.clear()
                return True
            return False

    def list(self) -> list[dict]:
        with self.lock:
            projects = [{key: project[key] for key in ("id", "title", "kind", "stage", "updated_at")}
                        for project in self.records.values()]
            for item in projects:
                current = self.records[item['id']].get('paper', {})
                item['paper_status'] = current.get('status') if current.get('source') else None
            return sorted(projects, key=lambda project: project["updated_at"], reverse=True)

    def read(self, project_id: str) -> dict:
        if not ID.fullmatch(project_id):
            raise FileNotFoundError(project_id)
        with self.lock:
            if project_id not in self.records:
                raise FileNotFoundError(project_id)
            project = deepcopy(self.records[project_id])
        scholar.ensure(project)
        paper_flow.ensure(project)
        return project

    def write(self, project: dict) -> dict:
        scholar.ensure(project)
        paper_flow.ensure(project)
        project.pop("studio_status", None)
        project["updated_at"] = timestamp()
        with self.lock:
            self.records[project["id"]] = deepcopy(project)
        return project

    def create(self, data: dict) -> dict:
        kind = data.get("kind", "custom")
        if kind not in ("demo", "custom"):
            raise ValueError("请选择项目类型。")
        title = data.get("title") or ("大直径 p–y 弹簧" if kind == "demo" else "新研究项目")
        if not isinstance(title, str) or not title.strip() or len(title) > 100:
            raise ValueError("项目名称应为 1–100 字符。")
        project = {
            "id": uuid.uuid4().hex, "title": title.strip(), "kind": kind, "stage": 1,
            "documents": [], "assessment": dict.fromkeys(ASSESSMENT_KEYS, ""),
            "model": {
                "baseline": "", "modified": "", "alpha_min": 0, "alpha_max": 2, "tolerance": 0.000001,
                "anchors": "x,d,p\n", "training": "x,d,p\n", "holdout": "x,d,p\n",
            },
            "run": None, "review": dict.fromkeys(REVIEW_KEYS, ""), "ai_draft": "", "ai_task": "",
            "created_at": timestamp(), "schema_version": 1,
        }
        with self.lock:
            if len(self.records) >= 20:
                raise ValueError("当前会话最多容纳 20 个项目，请先导出并清空会话。")
            if kind == "demo":
                project.update(demo_project_fields())
                samples = APP_ROOT / "sample"
                for name in ("T01.pdf", "N01.txt", "proposals.txt"):
                    file = samples / name
                    if file.is_file():
                        self.add_material(project, file.name, file.read_bytes())
            return self.write(project)

    def add_material(self, project: dict, name: str, content: bytes) -> None:
        if len(project["documents"]) >= 20:
            raise ValueError("每个临时项目最多导入 20 份材料。")
        digest = hashlib.sha256(content).hexdigest()
        if any(doc["sha256"] == digest for doc in project["documents"]):
            return
        entry = import_material(name, content)
        entry.update(id=uuid.uuid4().hex, sha256=digest)
        if sum(len(value) for value in self.materials.values()) + len(content) > 128 * 1024 * 1024:
            raise ValueError("本次会话的附件已达 128 MB，请导出需要的结果后清空会话。")
        self.materials[(project["id"], entry["id"])] = content
        project["documents"].append(entry)

    def execute(self, project_id: str, action: str, data: dict) -> dict:
        if action in ('paper/chunk', 'paper/generate'):
            with self.lock:
                snapshot = self.read(project_id)
                paper = paper_flow.ensure(snapshot)
                if not paper['source']:
                    raise ValueError('请先输入文献文件。')
                generation = paper['generation']
            if action == 'paper/chunk':
                result = paper_flow.analyze_chunk(paper, data)
            else:
                result = paper_flow.generate_program(paper, data)
            with self.lock:
                project = self.read(project_id)
                current = paper_flow.ensure(project)
                if current['generation'] != generation:
                    raise ValueError('文献或任务已改变，本次旧结果已丢弃。')
                if action == 'paper/chunk':
                    current['parts'][str(result['index'])] = result
                    current.update(program=None, result=None, run_ticket=None)
                    paper_flow.merge_parts(current)
                else:
                    current['program'], current['direction'] = result
                    current.update(result=None, run_ticket=None, status='generated')
                return self.write(project)
        if action.startswith('paper/'):
            if action == 'paper/import':
                with self.lock:
                    pending_project = self.read(project_id)
                    pending = paper_flow.ensure(pending_project)
                    intake_token = secrets.token_hex(12)
                    pending.update(intake_token=intake_token, generation=secrets.token_hex(12), run_ticket=None)
                    self.write(pending_project)
                name, encoded = data.get('name'), data.get('content_base64')
                if not isinstance(name, str) or not isinstance(encoded, str): raise ValueError('请选择文献。')
                try: content = base64.b64decode(encoded, validate=True)
                except (ValueError, binascii.Error) as error: raise ValueError('文献文件无法解码。') from error
                source = intake_paper(name, content)
            with self.lock:
                project = self.read(project_id)
                paper = paper_flow.ensure(project)
                if action == 'paper/import':
                    if paper.get('intake_token') != intake_token:
                        raise ValueError('已改用其他文献，旧的读取结果已丢弃。')
                    # Replacing the paper removes its old memory-only attachment.
                    if paper['source']:
                        old_id = paper['source']['id']
                        project['documents'] = [d for d in project['documents'] if d['id'] != old_id]
                        self.materials.pop((project_id, old_id), None)
                    if sum(map(len, self.materials.values())) + len(content) > 128 * 1024 * 1024:
                        raise ValueError('本次会话附件超过 128 MB，请先导出并清空会话。')
                    self.materials[(project_id, source['id'])] = content
                    project['documents'].append({'id': source['id'], 'name': source['name'], 'sha256': source['sha256'],
                                                 'page_count': source['page_count'], 'pages': source['pages'], 'warning': ''})
                    project.pop('paper', None)
                    paper = paper_flow.ensure(project)
                    paper.update(source=source, status='imported')
                    project['title'] = source['name'].rsplit('.', 1)[0][:100]
                elif action == 'paper/cancel':
                    paper.update(generation=secrets.token_hex(12), run_ticket=None, intake_token=None)
                elif action == 'paper/demo':
                    import paper_demo
                    paper_demo.seed(paper, APP_ROOT)
                elif action == 'paper/reset':
                    paper.update(generation=secrets.token_hex(12), parts={}, analysis=None, program=None, result=None, run_ticket=None, status='imported')
                elif action == 'paper/update':
                    if not paper['analysis']: raise ValueError('请先完成拆解。')
                    candidate = data.get('analysis')
                    if not isinstance(candidate, dict) or len(json.dumps(candidate, ensure_ascii=False)) > 2_000_000:
                        raise ValueError('核对内容格式无效或过大。')
                    # Apply only checked anchors/direction; original source and model evidence remain intact.
                    anchors = candidate.get('anchors', [])
                    if not isinstance(anchors, list) or len(anchors) > 5000: raise ValueError('锚点列表无效。')
                    normalized = []
                    for i, item in enumerate(anchors):
                        row = paper_flow.normalize_anchor(item, paper['source'], range(1, paper['source']['page_count'] + 1), (), f'u-a{i}')
                        if data.get('confirm_sources'):
                            row['source']['status'] = 'user-confirmed'
                            for value in row['tolerances'].values():
                                if value: value['kind'] = 'user-confirmed'
                        normalized.append(row)
                    paper['analysis']['anchors'] = normalized
                    paper['direction'] = paper_flow.text(data.get('direction', paper['direction']), 6000)
                    paper['user_notes'] = paper_flow.text(data.get('user_notes', paper.get('user_notes', '')), 24000)
                    paper.update(generation=secrets.token_hex(12), program=None, result=None, run_ticket=None, status='analyzed')
                elif action == 'paper/job':
                    job = paper_flow.execution_job(paper)
                    self.write(project)
                    return {'job': job}
                elif action == 'paper/result':
                    paper_flow.compare_execution(paper, data)
                elif action == 'paper/error':
                    if data.get('generation') != paper['generation']:
                        raise ValueError('旧任务的异常已忽略。')
                    paper['last_error'] = paper_flow.text(data.get('message', ''), 12000)
                    paper.update(status='generated' if paper['program'] else paper['status'], run_ticket=None)
                else: raise FileNotFoundError(action)
                return self.write(project)
        if action.startswith("studio/"):
            studio_action = action[7:]
            if studio_action in {"writing/rewrite", "research/search", "research/verify", "job"}:
                with self.lock:
                    snapshot = self.read(project_id)
                    signature = scholar.fingerprint(snapshot)
                result = scholar.remote_action(snapshot, studio_action, data)
                with self.lock:
                    project = self.read(project_id)
                    if scholar.fingerprint(project) != signature:
                        raise ValueError("请求期间项目内容已更新，请保留当前编辑并重新生成。")
                    scholar.apply_remote(project, result)
                    return self.write(project)
            with self.lock:
                project = self.read(project_id)
                if studio_action == "writing/import":
                    material = next((doc for doc in project["documents"] if doc["id"] == data.get("id")), None)
                    if material is None:
                        raise ValueError("请先导入文稿材料。")
                    from documents import manuscript_text
                    data = manuscript_text(material["name"], self.materials[(project_id, material["id"])])
                scholar.local_action(project, studio_action, data)
                return self.write(project)
        if action == "assist":
            snapshot = self.read(project_id)
            context = data.get("context")
            if isinstance(context, dict):
                field = "review" if data.get("task") == "review" else "assessment"
                keys = REVIEW_KEYS if field == "review" else ASSESSMENT_KEYS
                snapshot[field] = entered_fields({**snapshot[field], **context}, keys)
            draft = ask_model(snapshot, data)
            with self.lock:
                project = self.read(project_id)
                project.update(ai_draft=draft, ai_task=data["task"])
                return self.write(project)

        with self.lock:
            project = self.read(project_id)
            if action == "documents":
                name, encoded = data.get("name"), data.get("content_base64")
                if not isinstance(name, str) or not isinstance(encoded, str):
                    raise ValueError("请选择要导入的文件。")
                try:
                    content = base64.b64decode(encoded, validate=True)
                except (ValueError, binascii.Error) as error:
                    raise ValueError("文件内容无法解码。") from error
                self.add_material(project, name, content)
                project.update(ai_draft="", ai_task="")
            elif action == "assessment":
                assessment = entered_fields(data, ASSESSMENT_KEYS)
                if not assessment["question"] or not assessment["direction"]:
                    raise ValueError("请填写研究问题和确认的改进方向。")
                if assessment != project["assessment"]:
                    if project["run"]:
                        project["review"] = dict.fromkeys(REVIEW_KEYS, "")
                    if project.get("ai_task") == "review":
                        project.update(ai_draft="", ai_task="")
                    project.update(assessment=assessment, run=None, stage=2)
                else:
                    project["stage"] = max(2, project["stage"])
            elif action == "model":
                if project["stage"] < 2:
                    raise ValueError("请先确认选题与拆解。")
                model = validate_model(data)
                if model != project["model"]:
                    if project["run"]:
                        project["review"] = dict.fromkeys(REVIEW_KEYS, "")
                    if project.get("ai_task") == "review":
                        project.update(ai_draft="", ai_task="")
                    project.update(model=model, run=None, stage=3)
                else:
                    project["stage"] = max(3, project["stage"])
            elif action == "run":
                if project["stage"] < 3:
                    raise ValueError("请先确认公式及数据。")
                project.update(run=run_model(project["model"]), stage=4)
            elif action == "review":
                if not project["run"]:
                    raise ValueError("请先运行数值验收。")
                project["review"] = entered_fields(data, REVIEW_KEYS)
            elif action.startswith("documents/") and action.endswith("/remove"):
                doc_id = action.split("/")[1]
                if not ID.fullmatch(doc_id) or not any(doc["id"] == doc_id for doc in project["documents"]):
                    raise FileNotFoundError(doc_id)
                project["documents"] = [doc for doc in project["documents"] if doc["id"] != doc_id]
                current_paper = paper_flow.ensure(project)
                if current_paper['source'] and current_paper['source']['id'] == doc_id:
                    project.pop('paper', None)
                    paper_flow.ensure(project)
                project.update(ai_draft="", ai_task="")
                self.write(project)
                self.materials.pop((project_id, doc_id), None)
                return project
            else:
                raise FileNotFoundError(action)
            return self.write(project)


class HarnessServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, port: int, projects: Projects):
        super().__init__(("127.0.0.1", port), RequestHandler)
        self.projects = projects
        bound_port = self.server_address[1]
        self.hosts = {f"127.0.0.1:{bound_port}", f"localhost:{bound_port}"}
        self.origins = {f"http://{host}" for host in self.hosts}
        self.closed = threading.Event()
        self.reader_slots = threading.BoundedSemaphore(2)
        threading.Thread(target=self.expire_session, daemon=True).start()

    def expire_session(self):
        while not self.closed.wait(5):
            self.projects.expire()

    def server_close(self):
        self.closed.set()
        self.projects.clear()
        super().server_close()


class RequestHandler(BaseHTTPRequestHandler):
    server_version = "AcademicHarness"

    def log_message(self, fmt, *args):
        logging.debug(fmt, *args)

    def send_data(self, content: bytes, media: str, *, status: int = 200, filename: str | None = None, compute: bool = False):
        self.send_response(status)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if compute:
            base = f"http://{self.headers['Host']}/static/compute/"
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Security-Policy", f"default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' {base}; connect-src {base}; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'")
        else:
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; img-src 'self' data: blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
        if filename:
            self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(filename, safe='')}")
        self.end_headers()
        self.wfile.write(content)

    def send_json(self, data: dict, *, status: int = 200):
        if "studio" in data and "id" in data:
            data = {**data, "studio_status": scholar.describe(data)}
        self.send_data(json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8"), "application/json; charset=utf-8", status=status)

    def valid_request(self, mutate: bool) -> bool:
        origin = self.headers.get("Origin")
        return (
            self.headers.get("Host") in self.server.hosts
            and (origin is None or origin in self.server.origins)
            and (not mutate or secrets.compare_digest(self.headers.get("X-Harness-Token", ""), TOKEN))
            and (not self.headers.get("X-Harness-Session") or secrets.compare_digest(self.headers["X-Harness-Session"], self.server.projects.session))
        )

    def request_json(self) -> dict:
        if self.headers.get_content_type() != "application/json":
            raise ValueError("请求需为 JSON。")
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= MAX_BODY:
            raise ValueError("请求为空或超过文件大小限制。")
        body = json.loads(self.rfile.read(length))
        if not isinstance(body, dict):
            raise ValueError("请求需为 JSON 对象。")
        return body

    def route(self, mutate: bool):
        path = urlsplit(self.path).path
        if not mutate and path.startswith('/static/compute/') and self.headers.get('Host') in self.server.hosts:
            base = (APP_ROOT / 'static/compute').resolve()
            file = (base / path[len('/static/compute/'):]).resolve()
            types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm', '.zip': 'application/zip', '.whl': 'application/zip', '.py': 'text/plain; charset=utf-8'}
            if not file.is_relative_to(base) or not file.is_file() or file.suffix not in types:
                raise FileNotFoundError(path)
            self.send_data(file.read_bytes(), types[file.suffix], compute=True)
            return
        if not self.valid_request(mutate):
            self.send_json({"error": "请在本机打开应用并刷新页面。"}, status=HTTPStatus.FORBIDDEN)
            return
        path = urlsplit(self.path).path
        projects = self.server.projects
        if not mutate and path == "/":
            projects.clear(demo=True)
            html = (APP_ROOT / "static" / "index.html").read_text(encoding="utf-8").replace("__HARNESS_TOKEN__", TOKEN).replace("__HARNESS_SESSION__", projects.session)
            self.send_data(html.encode("utf-8"), "text/html; charset=utf-8")
        elif not mutate and path.startswith("/static/") and (name := path[8:]) in ASSETS:
            self.send_data((APP_ROOT / "static" / name).read_bytes(), ASSETS[name])
        elif not mutate and path.startswith("/static/vendor/"):
            name = path[len("/static/vendor/"):]
            base = (APP_ROOT / "static/vendor").resolve()
            file = (base / name).resolve()
            media = {".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                     ".css": "text/css; charset=utf-8", ".wasm": "application/wasm", ".bcmap": "application/octet-stream",
                     ".ttf": "font/ttf", ".pfb": "application/octet-stream", ".bin": "application/octet-stream"}
            if not file.is_relative_to(base) or not file.is_file() or file.suffix not in media:
                raise FileNotFoundError(path)
            self.send_data(file.read_bytes(), media[file.suffix])
        elif not mutate and path == "/api/status":
            self.send_json({"version": VERSION, "storage": "memory", "retention": "session-only", "idle_clear_seconds": 120})
        elif not mutate and path == "/api/reader/example":
            self.send_data((APP_ROOT / "sample/reader-demo.pdf").read_bytes(), "application/pdf")
        elif not mutate and path == '/api/paper/example':
            self.send_data((APP_ROOT / 'sample/paper-demo.pdf').read_bytes(), 'application/pdf')
        elif mutate and path == "/api/session/leave":
            self.request_json()
            projects.clear()
            self.send_json({"cleared": True})
        elif mutate and path == "/api/session/ping":
            self.request_json()
            projects.last_seen = time.monotonic()
            self.send_json({"active": True})
        elif mutate and path == "/api/reader/analyze":
            data = self.request_json()
            with projects.lock:
                current_session = projects.session
            if not self.server.reader_slots.acquire(blocking=False):
                raise ValueError("上一段文字仍在处理，请稍后再试。")
            try:
                from reader import analyze
                result = analyze(data)
                with projects.lock:
                    if current_session != projects.session:
                        raise ValueError("本次会话已清空，旧的阅读结果已丢弃。")
                self.send_json(result)
            finally:
                self.server.reader_slots.release()
        elif mutate and path == "/api/shutdown":
            self.request_json()
            projects.clear()
            self.send_json({"closed": True})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
        elif path == "/api/projects":
            self.send_json(projects.create(self.request_json()) if mutate else {"projects": projects.list()})
        elif match := re.fullmatch(r"/api/projects/([a-f0-9]{32})(?:/(.+))?", path):
            project_id, action = match.groups()
            if mutate and action:
                self.send_json(projects.execute(project_id, action, self.request_json()))
            elif not mutate and not action:
                self.send_json(projects.read(project_id))
            elif not mutate and action.startswith("export/"):
                self.export(projects.read(project_id), action[7:])
            elif not mutate and (download := re.fullmatch(r"documents/([a-f0-9]{32})/download", action)):
                doc_id = download[1]
                project = projects.read(project_id)
                material = next((doc for doc in project["documents"] if doc["id"] == doc_id), None)
                if material is None:
                    raise FileNotFoundError(doc_id)
                content = projects.materials[(project_id, doc_id)]
                self.send_data(content, "application/octet-stream", filename=material["name"])
            else:
                raise FileNotFoundError(path)
        else:
            raise FileNotFoundError(path)

    def export(self, project: dict, kind: str):
        if kind in ('paper-assessment', 'paper-report', 'paper-project'):
            from paper_export import report as paper_report, project_zip
            paper = paper_flow.ensure(project)
            if kind == 'paper-project':
                original = self.server.projects.materials.get((project['id'], paper['source']['id'])) if paper['source'] else None
                self.send_data(project_zip(project, original), 'application/zip', filename='文献复现工程.zip')
            else:
                self.send_data(paper_report(project, include_result=kind == 'paper-report'), DOCX,
                               filename='文献复现报告.docx' if kind == 'paper-report' else '文献拆解报告.docx')
        elif kind == "project":
            self.send_data(json.dumps(project, ensure_ascii=False, indent=2).encode("utf-8"), "application/json; charset=utf-8", filename="研究项目.json")
        elif kind in ("assessment", "final"):
            self.send_data(render_report(project, kind), DOCX, filename="拆解报告.docx" if kind == "assessment" else "验证报告.docx")
        elif kind == "results":
            self.send_data(results_csv(project), "text/csv; charset=utf-8", filename="数值结果.csv")
        elif kind in {"writing", "research", "peer", "process", "literature", "prisma", "included-ris", "bibliography"}:
            from studio_exports import export_studio
            content, media, filename = export_studio(project, kind, urlsplit(self.path).query)
            self.send_data(content, media, filename=filename)
        else:
            raise FileNotFoundError(kind)

    def dispatch(self, mutate: bool):
        try:
            self.route(mutate)
        except FileNotFoundError:
            self.send_json({"error": "没有找到该项目或资源。"}, status=HTTPStatus.NOT_FOUND)
        except (ValueError, UnicodeError) as err:
            self.send_json({"error": str(err)}, status=HTTPStatus.BAD_REQUEST)
        except ConnectionError:
            pass
        except Exception:
            self.send_json({"error": "本地操作失败，请检查输入格式后重试。"}, status=HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_GET(self):
        try:
            self.dispatch(False)
        except ConnectionError:
            pass

    def do_POST(self):
        try:
            self.dispatch(True)
        except ConnectionError:
            pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1", choices=["127.0.0.1"])
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--data-dir", type=Path, help="兼容旧参数；0.3 起不读取或保存项目目录")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    logging.basicConfig(level=logging.WARNING, format="%(message)s")
    projects = Projects()
    with HarnessServer(args.port, projects) as server:
        url = f"http://127.0.0.1:{server.server_address[1]}"
        print(f"Academic Harness {VERSION} ready at {url}", flush=True)
        if not args.no_browser:
            threading.Thread(target=webbrowser.open, args=(url,), daemon=True).start()
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
