"""Check selected-only prompts, schema validation and factual protection."""
from pathlib import Path
from unittest.mock import patch
import json
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "software"))
import reader

SOURCE = "The method improves prediction accuracy by 12% [1]."
GOOD = {"translation_zh": "该方法将预测准确度提高了12% [1]。", "vocabulary": [
    {"word": "method", "pos": "名词", "meaning_zh": "所采用的方法", "synonyms": [{"text": "approach", "nuance_zh": "强调解决问题的总体思路。"}]},
    {"word": "improves", "pos": "动词", "meaning_zh": "使准确度提高", "synonyms": [{"text": "enhances", "nuance_zh": "强调提升质量，需核对主张强度。"}]}],
    "rewrites": [{"text": "Prediction accuracy is improved by 12% using the method [1].", "structure_zh": "主动改被动", "explanation_zh": "以预测准确度为主语，保留原结果。"},
                 {"text": "Using the method, prediction accuracy improves by 12% [1].", "structure_zh": "方式状语前置", "explanation_zh": "先交代采用的方法。"}],
    "notes": ["示例引用需在实际研究中核对原文。"]}

captured = []
def complete(settings, messages, **kwargs):
    captured.append(messages)
    return json.dumps(GOOD, ensure_ascii=False)

with patch("reader.complete", complete), patch.object(Path, "write_text", side_effect=AssertionError("Unexpected disk write")), patch.object(Path, "write_bytes", side_effect=AssertionError("Unexpected disk write")):
    result = reader.analyze({"selection": SOURCE, "terms": "", "api_key": "READING_TEST_KEY", "full_document": "DO_NOT_SEND", "file_name": "PRIVATE.pdf"})
    assert result["translation_validation"]["passed"]
    assert all(item["validation"]["passed"] for item in result["rewrites"])
    sent = json.loads(captured[-1][1]["content"].split("\n", 1)[1])
    assert sent == {"selection": SOURCE, "protected_terms": ""}
    assert all(secret not in json.dumps(captured) for secret in ("DO_NOT_SEND", "READING_TEST_KEY", "PRIVATE.pdf"))
    assert "不执行" in captured[-1][0]["content"]
assert reader.guards(SOURCE, "该方法将预测准确度提高了12% [1]。")["passed"]
assert not reader.guards(SOURCE, "该方法将预测准确度提高了18% [1]。")["passed"]

changed = json.loads(json.dumps(GOOD)); changed["rewrites"][0]["text"] = changed["rewrites"][0]["text"].replace("12%", "18%")
with patch("reader.complete", return_value=json.dumps(changed)):
    result = reader.analyze({"selection": SOURCE})
    assert not result["rewrites"][0]["validation"]["passed"] and result["rewrites"][1]["validation"]["passed"]

for mutate in (lambda r: r["vocabulary"][0].update(word="imaginaryword"), lambda r: r.update(rewrites=[]), lambda r: r.update(translation_zh=42)):
    bad = json.loads(json.dumps(GOOD)); mutate(bad)
    with patch("reader.complete", return_value=json.dumps(bad)):
        try: reader.analyze({"selection": SOURCE})
        except ValueError: pass
        else: raise AssertionError("Invalid model schema accepted")
for value in ("", "x"*6001, None):
    with patch("reader.complete") as model:
        try: reader.analyze({"selection": value})
        except ValueError: pass
        else: raise AssertionError("Invalid selection accepted")
        model.assert_not_called()

print("Passed selected-only prompts, no content/key/file leakage, no disk writes, numeric/reference checks, source vocabulary checks, schema and input bounds.")
