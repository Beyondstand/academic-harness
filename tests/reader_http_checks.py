import json
from pathlib import Path
import re
import sys
import threading
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "software"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from app import Projects, HarnessServer, TOKEN
from reader_checks import GOOD, SOURCE

store = Projects()
with HarnessServer(0, store) as server:
    url = f"http://127.0.0.1:{server.server_address[1]}"
    thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
    def request(path, body=None, session=None):
        headers = {"Content-Type": "application/json", "X-Harness-Token": TOKEN}
        if session: headers["X-Harness-Session"] = session
        try: reply = urlopen(Request(url+path, data=None if body is None else json.dumps(body).encode(), headers=headers), timeout=10)
        except HTTPError as error: reply = error
        with reply: return reply.status, reply.read()
    ready, finish = threading.Event(), threading.Event()
    old = store.session
    def waiting(*args, **kwargs):
        ready.set(); assert finish.wait(5); return json.dumps(GOOD)
    outcome = []
    with patch("reader.complete", waiting):
        pending = threading.Thread(target=lambda: outcome.append(request("/api/reader/analyze", {"selection": SOURCE}, old)))
        pending.start(); assert ready.wait(5)
        assert request("/api/session/leave", {}, old)[0] == 200
        finish.set(); pending.join(6)
    assert not pending.is_alive() and outcome[0][0] == 400 and "旧的阅读结果" in outcome[0][1].decode()
    assert store.list() == [] and store.materials == {}
    assert request("/api/reader/analyze", {"selection": SOURCE}, old)[0] == 403
    with patch("reader.complete") as model:
        assert request("/api/reader/analyze", {"selection": "x"*6001})[0] == 400
        model.assert_not_called()
    assert request("/static/vendor/../../../app.py")[0] == 404
    assert server.reader_slots.acquire(False) and server.reader_slots.acquire(False)
    assert not server.reader_slots.acquire(False)
    assert request("/api/reader/analyze", {"selection": SOURCE})[0] == 400
    server.reader_slots.release(); server.reader_slots.release()
    server.shutdown(); thread.join(5)
print("Passed HTTP session reset drops old analysis, stale session rejected, selection bounds, dependency path isolation, concurrency cap and slot recovery.")
