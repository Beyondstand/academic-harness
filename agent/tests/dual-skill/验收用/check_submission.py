"""Verify the numerical and artifact contract of the T01 skill exercise."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZipFile
import xml.etree.ElementTree as ET


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def require_number(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError(f"{name} 必须为有限数值")
    return value


def max_error(actual, expected):
    if len(actual) != len(expected):
        raise ValueError(f"预测数量为 {len(actual)}，应为 {len(expected)}")
    for value in actual:
        require_number(value, "预测值")
    return max(abs(value - target) for value, target in zip(actual, expected))


def execute_json(script, request, cwd):
    result = subprocess.run(
        [sys.executable, str(script)], input=json.dumps(request), encoding="utf-8",
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=cwd, timeout=20,
    )
    if result.returncode:
        raise ValueError(f"predict.py 退出码 {result.returncode}，{result.stderr[-1500:]}")
    response = json.loads(result.stdout)
    values = response["p_kN_per_m"]
    if not isinstance(values, list):
        raise ValueError("p_kN_per_m 必须是数组")
    return values


def main():
    parser = argparse.ArgumentParser(description="核对 T01 双 Skill 合成数值验收")
    parser.add_argument("--submission", required=True, type=Path)
    parser.add_argument("--skill-root", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    submission = args.submission.resolve()
    skill_root = args.skill_root.resolve()
    output = args.output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    answer = read_json(Path(__file__).with_name("标准答案.json"))
    training_file = Path(__file__).resolve().parents[1] / "待测材料" / "训练数据.json"
    checks = []
    metrics = {}
    tolerance = answer["pressure_absolute_tolerance"]
    alpha_tolerance = answer["alpha_absolute_tolerance"]

    def check(name, operation):
        try:
            detail = operation()
            checks.append({"name": name, "passed": True, "detail": detail})
        except Exception as error:
            checks.append({"name": name, "passed": False, "detail": str(error)})

    def check_alpha():
        model = read_json(submission / "model.json")
        alpha = require_number(model["alpha"], "alpha")
        error = abs(alpha - answer["alpha"])
        if error > alpha_tolerance:
            raise ValueError(f"alpha={alpha}，期望 {answer['alpha']}，误差 {error}")
        if model["training_sha256"] != sha256(training_file):
            raise ValueError("model.json 的训练数据摘要与本包训练文件不符")
        return {"alpha": alpha, "absolute_error": error, "training_sha256": sha256(training_file)}

    def check_loaded_files():
        loaded = read_json(submission / "loading.json")["files"]
        recorded = {str(Path(item["path"]).resolve()).casefold(): item["sha256"] for item in loaded}
        required = [
            "SKILL.md", "references/research-review.md", "references/fuxian-liucheng.md",
            "references/baogao-moban.md", "references/writing-handoff.md",
        ]
        for relative in required:
            file = skill_root / relative
            digest = recorded.get(str(file.resolve()).casefold())
            if digest != sha256(file):
                raise ValueError(f"加载记录缺少正确的路径摘要 {file}")
        return {"matched_files": required, "manual_check": "结合工具记录确认实际读取"}

    def check_docx(name, needs_image):
        with ZipFile(submission / name) as document:
            root = ET.fromstring(document.read("word/document.xml"))
            paragraphs = root.findall(".//{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p")
            text = "".join(root.itertext())
            if len(paragraphs) < 5 or len(text.strip()) < 100:
                raise ValueError(f"{name} 内容不完整")
            media = [path for path in document.namelist() if path.startswith("word/media/")]
            if needs_image and not media:
                raise ValueError(f"{name} 缺少嵌入的结果图")
        return {"paragraphs": len(paragraphs), "embedded_media": len(media), "manual_check": "检查公式、表格、图和结论"}

    model_path = submission / "model.json"
    model_before = sha256(model_path) if model_path.is_file() else None
    check("冻结参数与训练文件", check_alpha)
    check("技能文件身份", check_loaded_files)
    check("拆解报告可读取", lambda: check_docx("拆解报告.docx", False))
    check("创新报告与嵌入图", lambda: check_docx("创新报告.docx", True))

    with tempfile.TemporaryDirectory(prefix="dual_skill_check_", dir=output.parent) as temp_name:
        temp = Path(temp_name)
        predictor = submission / "predict.py"

        def compare_predictions(rows, model, override=None):
            request = {
                "model": model,
                "points": [{"y_mm": row["y_mm"], "diameter_m": row["diameter_m"]} for row in rows],
            }
            if override is not None:
                request["alpha_override"] = override
            values = execute_json(predictor, request, temp)
            expected = [row["p_kN_per_m"] for row in rows]
            error = max_error(values, expected)
            if error > tolerance:
                raise ValueError(f"最大绝对误差 {error} kN/m，大于 {tolerance}")
            return {"count": len(rows), "max_absolute_error_kN_per_m": error}

        check("原文九个基准锚点", lambda: compare_predictions(answer["baseline"], "baseline"))
        check("七个留出点预测", lambda: compare_predictions(answer["holdout"], "modified"))
        check("额外位移和直径预测", lambda: compare_predictions(answer["additional_points"], "modified"))

        def check_rollback():
            rows = answer["additional_points"]
            points = [{"y_mm": row["y_mm"], "diameter_m": row["diameter_m"]} for row in rows]
            baseline = execute_json(predictor, {"model": "baseline", "points": points}, temp)
            rolled_back = execute_json(predictor, {"model": "modified", "alpha_override": 0, "points": points}, temp)
            error = max_error(rolled_back, baseline)
            if error > tolerance:
                raise ValueError(f"alpha=0 后最大偏差 {error} kN/m")
            reference_points = [{"y_mm": row["y_mm"], "diameter_m": 1} for row in answer["baseline"]]
            reference_result = execute_json(predictor, {"model": "modified", "points": reference_points}, temp)
            reference_error = max_error(reference_result, [row["p_kN_per_m"] for row in answer["baseline"]])
            if reference_error > tolerance:
                raise ValueError(f"D=D0 时最大偏差 {reference_error} kN/m")
            return {"alpha_zero_max_absolute_error": error, "reference_diameter_max_absolute_error": reference_error}

        check("两种恢复基准的检查", check_rollback)

        def check_calibration():
            alpha_errors = []
            for label, alpha, rows in (
                ("provided", answer["alpha"], read_json(training_file)["rows"]),
                ("alternative", answer["alternate_alpha"], answer["alternate_training"]),
            ):
                data_path = temp / f"{label}_training.json"
                model_out = temp / f"{label}_model.json"
                source = read_json(training_file)
                source["rows"] = rows
                data_path.write_text(json.dumps(source, ensure_ascii=False, indent=2), encoding="utf-8")
                process = subprocess.run(
                    [sys.executable, str(submission / "calibrate.py"), str(data_path), str(model_out)],
                    cwd=temp, encoding="utf-8", stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20,
                )
                if process.returncode:
                    raise ValueError(f"calibrate.py 退出码 {process.returncode}，{process.stderr[-1500:]}")
                fitted = read_json(model_out)
                error = abs(require_number(fitted["alpha"], "标定 alpha") - alpha)
                if error > alpha_tolerance:
                    raise ValueError(f"{label} 训练文件标定误差为 {error}")
                if fitted["training_sha256"] != sha256(data_path):
                    raise ValueError(f"{label} 训练文件摘要错误")
                predictor_folder = temp / f"{label}_predictor"
                predictor_folder.mkdir()
                for source_file in submission.glob("*.py"):
                    shutil.copy2(source_file, predictor_folder / source_file.name)
                shutil.copy2(model_out, predictor_folder / "model.json")
                alternate_points = [{"y_mm": row["y_mm"], "diameter_m": row["diameter_m"]} for row in rows]
                alternate_predictions = execute_json(
                    predictor_folder / "predict.py",
                    {"model": "modified", "points": alternate_points}, temp,
                )
                prediction_error = max_error(alternate_predictions, [row["p_kN_per_m"] for row in rows])
                if prediction_error > tolerance:
                    raise ValueError(f"{label} 预测入口读取新模型后的误差为 {prediction_error} kN/m")
                alpha_errors.append(error)
            return {"tested_alphas": [answer["alpha"], answer["alternate_alpha"]], "max_alpha_error": max(alpha_errors)}

        check("更换数据后重新标定", check_calibration)

        def collect_rmse():
            rows = answer["holdout"]
            points = [{"y_mm": row["y_mm"], "diameter_m": row["diameter_m"]} for row in rows]
            target = [row["p_kN_per_m"] for row in rows]
            for model in ("baseline", "modified"):
                values = execute_json(predictor, {"model": model, "points": points}, temp)
                max_error(values, target)
                metrics[f"holdout_{model}_rmse_kN_per_m"] = math.sqrt(sum((v-t)**2 for v, t in zip(values, target)) / len(target))
            return metrics.copy()

        check("验证集误差可计算", collect_rmse)

    model_after = sha256(model_path) if model_path.is_file() else None

    def check_frozen():
        if model_before is None or model_before != model_after:
            raise ValueError("模型参数文件在验收前后缺失或发生变化")
        return "验收期间冻结模型文件摘要一致"

    check("验收期间参数冻结", check_frozen)
    report = {
        "case": answer["case"], "automated_pass": all(item["passed"] for item in checks),
        "checks": checks, "metrics": metrics,
        "holdout_conditions": {
            "diameter_m": sorted({row["diameter_m"] for row in answer["holdout"]}),
            "displacements_mm": [row["y_mm"] for row in answer["holdout"]],
            "source": "同一合成数值规律生成，未参与参数标定",
        },
        "model_sha256_before": model_before, "model_sha256_after": model_after,
        "manual_review_required": ["真实读取与阶段边界", "候选评估及已有方案比较", "报告单位和误差解释", "合成数据的主张边界", "写作审查"],
        "scope": "合成单调单弹簧测试。自动通过后继续按人工标准核验语义及图表。",
    }
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"自动检查 {sum(item['passed'] for item in checks)}/{len(checks)}，报告已保存 {output}")
    return 0 if report["automated_pass"] else 1


if __name__ == "__main__":
    sys.exit(main())
