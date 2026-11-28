"""Check memory storage, legacy isolation, idle expiry and stale model requests."""
import sys
from pathlib import Path
from unittest.mock import patch
import tempfile
import threading

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "software"))
from app import Projects

with tempfile.TemporaryDirectory() as temp:
    legacy = Path(temp) / "legacy"
    legacy.mkdir()
    old = legacy / "private.txt"
    old.write_text("legacy-data-must-remain-untouched", encoding="utf-8")
    def blocked(*args, **kwargs):
        raise AssertionError("An input storage operation attempted to write to disk")
    with patch.object(Path, "write_text", blocked), patch.object(Path, "write_bytes", blocked), patch.object(Path, "mkdir", blocked):
        store = Projects(legacy)
        project = store.create({"kind": "custom", "title": "private-session-probe"})
        store.add_material(project, "probe.txt", b"private-attachment-probe")
        store.write(project)
        assert len(store.read(project["id"])["documents"]) == 1
        entry = store.read(project["id"])
        entry["title"] = "a detached snapshot"
        assert store.read(project["id"])["title"] == "private-session-probe"
        # Expiry does not depend on the user's willingness to close a tab cleanly.
        assert not store.expire(store.last_seen + 119)
        assert store.expire(store.last_seen + 121)
        assert store.list() == [] and store.materials == {}
        store.clear(demo=True)
        project = store.create({"kind": "custom", "title": "pending-request"})
        ready, finish = threading.Event(), threading.Event()
        errors = []
        def remote(*args):
            ready.set(); finish.wait(5)
            return {"test": "stale-content"}
        def worker():
            try:
                store.execute(project["id"], "studio/job", {})
            except Exception as error:
                errors.append(error)
        with patch("scholar.remote_action", remote):
            thread = threading.Thread(target=worker)
            thread.start(); assert ready.wait(5)
            store.clear(); finish.set(); thread.join(5)
        assert not thread.is_alive() and len(errors) == 1 and isinstance(errors[0], FileNotFoundError)
        assert store.list() == []
    assert list(legacy.iterdir()) == [old]
    assert old.read_text(encoding="utf-8") == "legacy-data-must-remain-untouched"
print("Passed: no disk writes, old-data isolation, detached snapshots, memory attachments, idle expiry, stale request rejection.")
