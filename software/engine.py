"""Deterministic evaluation for a scalar baseline and a one-parameter revision."""

import ast
import csv
from dataclasses import dataclass
import hashlib
import io
import json
import math
import operator
from pathlib import Path


SAMPLE = Path(__file__).resolve().with_name("sample")
TABLES = {"anchors": "基准锚点", "training": "训练数据", "holdout": "留出数据"}
DEMO_BASELINE = "x / (1 + abs(x) / 100)"
DEMO_MODIFIED = "x / (1 + abs(x) / (100 * (1 + alpha * (d - 1))))"
OPERATORS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
}
FUNCTIONS = {
    "abs": abs, "sqrt": math.sqrt, "log": math.log, "log10": math.log10,
    "exp": math.exp, "min": min, "max": max, "sin": math.sin,
    "cos": math.cos, "tan": math.tan, "tanh": math.tanh,
}
CONSTANTS = {"pi": math.pi, "e": math.e}
GRID_STEPS = 192


@dataclass
class PreparedModel:
    data: dict
    baseline: object
    modified: object
    tables: dict


def _number(value, label):
    if isinstance(value, bool) or not isinstance(value, (float, int, str)):
        raise ValueError(f"{label}须为有限数字。")
    try:
        number = float(value)
    except (ValueError, OverflowError) as exc:
        raise ValueError(f"{label}须为有限数字。") from exc
    if not math.isfinite(number):
        raise ValueError(f"{label}须为有限数字。")
    return number if number else 0.0


def _power(base, exponent):
    if not -128 <= exponent <= 128:
        raise ValueError("幂运算的指数须在 -128 到 128 之间。")
    result = base ** exponent
    if isinstance(result, complex):
        raise ValueError("幂运算须产生实数。")
    return result


def _compile_formula(source, label, with_alpha):
    if not isinstance(source, str) or not source.strip() or len(source) > 800:
        raise ValueError(f"{label}须为 1 至 800 字符的数学表达式。")
    try:
        expression = ast.parse(source.strip().replace("^", "**"), mode="eval").body
    except (SyntaxError, RecursionError, ValueError) as exc:
        raise ValueError(f"{label}语法有误。使用类似 x / (1 + abs(x) / 100) 的写法。") from exc
    nodes = list(ast.walk(expression))
    if len(nodes) > 160:
        raise ValueError(f"{label}过长，请简化表达式。")
    if with_alpha and not any(isinstance(node, ast.Name) and node.id == "alpha" for node in nodes):
        raise ValueError("改进公式须包含待标定参数 alpha。")
    variables = {"x": 0, "d": 1}
    if with_alpha:
        variables["alpha"] = 2

    def assemble(node):
        if isinstance(node, ast.Constant):
            if type(node.value) not in (float, int):
                raise ValueError(f"{label}只接受数字常量。")
            value = _number(node.value, label)
            return lambda values: value
        if isinstance(node, ast.Name):
            if node.id in variables:
                return operator.itemgetter(variables[node.id])
            if node.id in CONSTANTS:
                value = CONSTANTS[node.id]
                return lambda values: value
            raise ValueError(f"{label}含有未知变量 {node.id}。")
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
            operand = assemble(node.operand)
            return operand if isinstance(node.op, ast.UAdd) else lambda values: -operand(values)
        if isinstance(node, ast.BinOp):
            function = _power if isinstance(node.op, ast.Pow) else OPERATORS.get(type(node.op))
            if function is not None:
                left = assemble(node.left)
                right = assemble(node.right)
                return lambda values: function(left(values), right(values))
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in FUNCTIONS:
            name = node.func.id
            count = len(node.args)
            acceptable = 2 <= count <= 8 if name in ("min", "max") else count == 1
            if node.keywords or not acceptable:
                raise ValueError(f"{label}中的 {name} 参数数量有误。")
            function = FUNCTIONS[name]
            arguments = tuple(assemble(argument) for argument in node.args)
            if count == 1:
                return lambda values: function(arguments[0](values))
            return lambda values: function(*(argument(values) for argument in arguments))
        raise ValueError(f"{label}仅接受 x、d、适用时的 alpha、数字、括号和受支持的数学运算。")

    evaluate = assemble(expression)

    def formula(x, d, alpha=0.0):
        result = evaluate((x, d, alpha))
        if not math.isfinite(result):
            raise ValueError("公式计算结果须为有限实数。")
        return result

    return formula


def _read_csv(source, label):
    if not isinstance(source, str) or len(source) > 128_000:
        raise ValueError(f"{label}须为小于 128 KB 的 CSV 文本。")
    reader = csv.reader(io.StringIO(source.strip().lstrip("\ufeff")), skipinitialspace=True, strict=True)
    rows = []
    try:
        header = next(reader, [])
        if [cell.strip().lower() for cell in header] != ["x", "d", "p"]:
            raise ValueError(f"{label}第一行必须是 x,d,p。")
        for row in reader:
            if not row or not any(cell.strip() for cell in row):
                continue
            if len(row) != 3:
                raise ValueError(f"{label}第 {reader.line_num} 行须包含 x,d,p。")
            if len(rows) >= 1000:
                raise ValueError(f"{label}最多允许 1000 行数据。")
            numbers = tuple(_number(cell.strip(), f"{label}第 {reader.line_num} 行的 {key} ")
                            for key, cell in zip("xdp", row))
            rows.append(numbers)
    except csv.Error as exc:
        raise ValueError(f"{label}第 {reader.line_num} 行 CSV 格式有误。") from exc
    if not rows:
        raise ValueError(f"{label}至少需要一行数据。")
    return rows


def _prepare(model):
    if not isinstance(model, dict):
        raise ValueError("模型格式有误。")
    baseline = _compile_formula(model.get("baseline"), "基准公式", False)
    modified = _compile_formula(model.get("modified"), "改进公式", True)
    alpha_min = _number(model.get("alpha_min"), "alpha 下界")
    alpha_max = _number(model.get("alpha_max"), "alpha 上界")
    if alpha_min >= alpha_max or not math.isfinite(alpha_max - alpha_min):
        raise ValueError("alpha 上界须大于下界，且搜索区间须有限。")
    tolerance = _number(model.get("tolerance"), "绝对误差容差")
    if tolerance <= 0:
        raise ValueError("绝对误差容差须大于 0。")
    tables = {key: _read_csv(model.get(key), label) for key, label in TABLES.items()}
    training_cases = {(x, d) for x, d, _ in tables["training"]}
    overlap = next(((x, d) for x, d, _ in tables["holdout"] if (x, d) in training_cases), None)
    if overlap is not None:
        raise ValueError(f"训练数据与留出数据的工况重复（x={overlap[0]:g}，d={overlap[1]:g}），请按工况拆分。")
    normalized = {
        "baseline": model["baseline"].strip(), "modified": model["modified"].strip(),
        "alpha_min": alpha_min, "alpha_max": alpha_max, "tolerance": tolerance,
        **{key: model[key].strip().lstrip("\ufeff") for key in TABLES},
    }
    return PreparedModel(normalized, baseline, modified, tables)


def validate_model(model):
    """Validate the formulas, numeric bounds, and input tables before running."""
    return _prepare(model).data


def _rmse(errors):
    root_count = math.sqrt(len(errors))
    return math.hypot(*(error / root_count for error in errors))


def _fit_alpha(formula, rows, lower, upper):
    """Search a fixed grid and refine the best neighboring interval."""
    scores = {}
    first = None
    informative = False

    def objective(alpha):
        nonlocal first, informative
        if alpha not in scores:
            try:
                calculated = [formula(x, d, alpha) for x, d, _ in rows]
                error = _rmse([value - row[2] for value, row in zip(calculated, rows)])
            except (ValueError, ArithmeticError):
                error = math.inf
            if math.isfinite(error):
                if first is None:
                    first = calculated
                elif calculated != first:
                    informative = True
            scores[alpha] = error
        return scores[alpha]

    width = upper - lower
    grid = [lower + width * (i / GRID_STEPS) for i in range(GRID_STEPS)] + [upper]
    best_index = min(range(len(grid)), key=lambda i: objective(grid[i]))
    if not math.isfinite(objective(grid[best_index])):
        raise ValueError("给定 alpha 区间内，采样点上没有可计算的训练工况。请核对公式、数据和区间。")
    left = grid[max(0, best_index - 1)]
    right = grid[min(GRID_STEPS, best_index + 1)]
    ratio = (math.sqrt(5) - 1) / 2
    for _ in range(85):
        c = left + (right - left) * (1 - ratio)
        d = left + (right - left) * ratio
        if not left < c < d < right:
            break
        if objective(c) <= objective(d):
            right = d
        else:
            left = c
    objective(left + (right - left) / 2)
    if not informative:
        raise ValueError("改变 alpha 后训练预测没有变化。请换用能识别该参数的训练工况。")
    best = min(scores, key=lambda candidate: (scores[candidate], candidate))
    return best if best else 0.0


def _predictions(tables, baseline, modified, alpha):
    combined = {}
    for key, rows in tables.items():
        predictions = []
        for index, (x, d, expected) in enumerate(rows, start=1):
            try:
                original = baseline(x, d)
                revision = modified(x, d, alpha)
                original_error = abs(original - expected)
                revision_error = abs(revision - expected)
            except (ValueError, ArithmeticError) as exc:
                raise ValueError(f"{TABLES[key]}第 {index} 个点计算失败。请核对公式和输入范围。") from exc
            if not math.isfinite(max(original_error, revision_error)):
                raise ValueError(f"{TABLES[key]}第 {index} 个点的误差超出数值范围。")
            predictions.append({
                "x": x, "d": d, "p": expected, "baseline": original, "modified": revision,
                "baseline_error": original_error, "modified_error": revision_error,
            })
        combined[key] = predictions
    return combined


def _rollback(rows, modified):
    try:
        error = max(abs(modified(row["x"], row["d"], 0) - row["baseline"])
                    for group in rows.values() for row in group)
    except (ValueError, ArithmeticError):
        return None
    return error if math.isfinite(error) else None


def _freeze(data, training, alpha):
    material = {key: data[key] for key in ("baseline", "modified", "alpha_min", "alpha_max")}
    material.update({"schema": 1, "fit": "grid192-golden-rmse", "alpha": alpha, "training": training})
    b = json.dumps(material, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")
    return hashlib.sha256(b).hexdigest()


def run_model(model):
    """Fit only on training data, then evaluate both models against the held-out data."""
    prepared = _prepare(model)
    data, baseline, modified, tables = prepared.data, prepared.baseline, prepared.modified, prepared.tables
    alpha = _fit_alpha(modified, tables["training"], data["alpha_min"], data["alpha_max"])
    frozen_sha256 = _freeze(data, tables["training"], alpha)
    rows = _predictions(tables, baseline, modified, alpha)
    tolerance = data["tolerance"]

    anchor_errors = [row["baseline_error"] for row in rows["anchors"]]
    anchor_passed = sum(error <= tolerance for error in anchor_errors)
    anchor_max_error = max(anchor_errors)
    training_rmse = _rmse([row["modified_error"] for row in rows["training"]])
    training_max_error = max(row["modified_error"] for row in rows["training"])
    original_rmse = _rmse([row["baseline_error"] for row in rows["holdout"]])
    revision_rmse = _rmse([row["modified_error"] for row in rows["holdout"]])
    holdout_max_error = max(row["modified_error"] for row in rows["holdout"])
    rollback_error = _rollback(rows, modified)
    checks = []

    def check(name, passed, detail):
        checks.append({"name": name, "passed": passed, "detail": detail})

    check("基准锚点复现", anchor_passed == len(anchor_errors),
          f"{anchor_passed}/{len(anchor_errors)} 个点通过，最大绝对误差 {anchor_max_error:.6g}，容差 {tolerance:.6g}。")
    check("训练数据拟合", training_max_error <= tolerance,
          f"仅使用 {len(rows['training'])} 个训练点标定 alpha={alpha:.8g}，训练 RMSE {training_rmse:.6g}。"
          f"最大绝对误差 {training_max_error:.6g}。")
    check("留出数据验证", holdout_max_error <= tolerance,
          f"冻结参数后检查 {len(rows['holdout'])} 个留出点，最大绝对误差 {holdout_max_error:.6g}。")
    check("留出误差下降", revision_rmse < original_rmse,
          f"基准 RMSE {original_rmse:.6g}，改进 RMSE {revision_rmse:.6g}。")
    if rollback_error is None:
        check("参数置零退化检查", False, "alpha=0 时部分输入无法取得有限结果。")
    else:
        check("参数置零退化检查", rollback_error <= tolerance,
              f"在全部 {sum(len(group) for group in rows.values())} 个输入点比较 alpha=0 与基准，最大差值 {rollback_error:.6g}。")
    if data["baseline"] == DEMO_BASELINE and data["modified"] == DEMO_MODIFIED:
        reference_points = {row["x"] for group in rows.values() for row in group}
        reference_error = max(abs(modified(x, 1, alpha) - baseline(x, 1)) for x in reference_points)
        check("参考直径退化检查", reference_error <= tolerance,
              f"在 {len(reference_points)} 个位移点验证 d=1 回到基准，最大差值 {reference_error:.6g}。")
    series = [{"x": row["x"], "d": row["d"], "baseline": row["baseline"],
               "modified": row["modified"], "expected": row["p"]}
              for row in sorted(rows["holdout"], key=lambda row: (row["d"], row["x"]))]
    return {
        "alpha": alpha, "frozen_sha256": frozen_sha256, "checks": checks,
        "metrics": {
            "baseline_anchors": anchor_passed, "baseline_anchor_count": len(anchor_errors),
            "training_count": len(rows["training"]), "training_rmse": training_rmse,
            "holdout_count": len(rows["holdout"]), "holdout_baseline_rmse": original_rmse,
            "holdout_modified_rmse": revision_rmse, "anchor_max_error": anchor_max_error,
            "holdout_max_error": holdout_max_error, "rollback_max_error": rollback_error,
        },
        "series": series, "rows": rows,
    }


def demo_project_fields():
    """Return a fresh T01 project with bundled source notes and measured expectations."""
    return {
        "assessment": {
            "question": "在保持初始刚度的前提下，线性修改极限反力能否复现较大直径的合成单调 p-y 响应？",
            "prior": "已有方案 N01 在同一双曲线模型中保持 k 不变，并引入相同的线性直径修正。材料为合成内部备忘，未实际发表。",
            "notes": "T01 第 1 页式（1）和表 1 提供公式与 9 个数值锚点。输入 x 为位移（mm），d 为直径（m），输出 p 为单位桩长反力（kN/m）。假设限于单弹簧单调响应。\n方案 A 将所有反力放大 20%，会在 25 mm 的基准锚点产生 4 kN/m 的偏差。方案 B 能以参考直径和参数置零检验是否回到基准，但核心公式与 N01 相同。",
            "direction": "将方案 B 作为已知公式的数值复现练习。仅用 3 个 D=2 m 合成训练点标定，冻结后验证 7 个未见位移点。",
        },
        "model": {
            "baseline": DEMO_BASELINE, "modified": DEMO_MODIFIED,
            "alpha_min": 0.0, "alpha_max": 2.0, "tolerance": 1e-6,
            **{key: (SAMPLE / f"{key}.csv").read_text(encoding="utf-8").strip() for key in TABLES},
        },
        "review": {
            "claims": "基准数值对齐 | T01 表 1 与锚点误差表 | 以检查结果为准\n指定工况的改进一致性 | 冻结参数后的合成留出验证 | 仅限所列工况\n公式有既有来源 | 已有方案 N01 | 沿用既有公式",
            "summary": "本例检验单弹簧合成数据下的数值一致性。材料只覆盖单调响应，实体试验、循环加载、整桩模型与工程设计适用性需另行验证。",
        },
    }
