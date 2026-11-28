"""Portable numerical comparison shared by desktop and exported projects."""
import json
import math
import re
from datetime import datetime, timezone

def timestamp(): return datetime.now(timezone.utc).isoformat(timespec="seconds")

def rmse(values):
    if not all(math.isfinite(x) for x in values): raise ValueError('误差超出数值范围，请检查单位或对模型缩放。')
    scale=max((abs(x) for x in values),default=0)
    return scale*math.sqrt(sum((x/scale)**2 for x in values)/len(values)) if scale else 0.0

def number(value):
    if isinstance(value, bool) or not isinstance(value, (float, int)) or not math.isfinite(value):
        raise ValueError('模型的数值字段必须为有限数字。')
    return float(value)


def numeric_map(value, *, optional=False):
    if optional and value is None: return {}
    if not isinstance(value, dict) or (not value and not optional) or len(value) > 100: raise ValueError('输出必须为具名数值。')
    result = {}
    for key, item in value.items():
        if not isinstance(key, str) or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,59}', key): raise ValueError('变量名称请用英文标识符。')
        result[key] = number(item)
    return result



def evaluate(program, execution, source_sha256):
    result = execution
    if not isinstance(result, dict) or len(json.dumps(result, allow_nan=False)) > 2_000_000: raise ValueError('运行结果无效。')
    predictions = result.get('predictions')
    cases = program['cases']
    if not isinstance(predictions, list) or len(predictions) != len(cases): raise ValueError('工况输出数量与本次运行不符。')
    lookup = {}
    for row in predictions:
        if row.get('id') in lookup: raise ValueError('运行结果存在重复工况。')
        lookup[row.get('id')] = {k: (numeric_map(row[k]) if row.get(k) is not None else None) for k in ('baseline', 'revised', 'rollback')}
    rows, rollbacks = [], []
    for case in cases:
        actual = lookup.get(case['id'])
        if not actual or not actual['baseline'] or not actual['revised']: raise ValueError('运行结果缺少基准或改进输出。')
        for key, expected in case['expected'].items():
            if key not in actual['baseline'] or key not in actual['revised']: raise ValueError('运行输出缺少要求的变量：' + key)
            tol = case['tolerances'].get(key)
            allowed = max(tol['absolute'], tol['relative'] * abs(expected)) if tol else None
            which = 'revised' if case['role'] != 'baseline' else 'baseline'
            observed = actual[which][key]
            absolute = abs(observed - expected)
            if not math.isfinite(absolute) or (allowed is not None and not math.isfinite(allowed)):
                raise ValueError('误差或容差超出数值范围，请检查单位或对模型缩放。')
            located = case['source']['status'] in ('text-located', 'user-confirmed')
            reliable_tol = tol and tol['kind'] != 'suggested-needs-review'
            status = 'failed' if allowed is not None and absolute > allowed else ('passed' if allowed is not None and located and reliable_tol and case['kind'] != 'D' else 'pending')
            rows.append({'case_id': case['id'], 'label': case['label'], 'role': case['role'], 'output': key,
                         'inputs': case['inputs'], 'unit': case.get('output_units', {}).get(key, '未标注'), 'expected': expected, 'baseline': actual['baseline'][key], 'revised': actual['revised'][key],
                         'observed': observed, 'absolute_error': absolute, 'relative_error': absolute / abs(expected) if expected else None,
                         'allowed_error': allowed, 'tolerance': tol, 'source': case['source'], 'kind': case['kind'], 'status': status})
        if actual['rollback']:
            for key, baseline in actual['baseline'].items():
                if key not in actual['rollback']: raise ValueError('退化输出缺少变量：' + key)
                tol = case['tolerances'].get(key)
                limit = max(tol['absolute'], tol['relative'] * abs(baseline)) if tol else 1e-9 * max(1, abs(baseline))
                error = abs(actual['rollback'][key] - baseline)
                if not math.isfinite(error) or not math.isfinite(limit): raise ValueError('退化差值超出数值范围。')
                rollbacks.append({'case_id': case['id'], 'output': key, 'error': error, 'allowed_error': limit, 'status': 'passed' if error <= limit else 'failed'})
    def aggregate(items):
        return 'failed' if any(x['status'] == 'failed' for x in items) else ('passed' if items and all(x['status'] == 'passed' for x in items) else 'pending')
    anchors = [r for r in rows if r['role'] == 'baseline']
    validation = [r for r in rows if r['role'] == 'validation']
    training = [r for r in rows if r['role'] == 'training']
    checks = [{'name': '原文基准锚点', 'status': aggregate(anchors), 'detail': f'{sum(x["status"] == "passed" for x in anchors)}/{len(anchors)} 项通过；图像估读、缺容差或定位未核对的项保持待核。'},
              {'name': '训练/标定工况', 'status': aggregate(training), 'detail': f'{len(training)} 项；不作为独立验证。'},
              {'name': '原文留出/验证工况', 'status': aggregate(validation), 'detail': f'{len(validation)} 项。来源的独立性仍需核对原文实验设计。' if validation else '未提供独立验证数据，不能声称改进准确度已获验证。'},
              {'name': '关闭新机制的退化检查', 'status': aggregate(rollbacks), 'detail': f'{len(rollbacks)} 个输出对照。' if rollbacks else '未定义可执行的关闭机制参数，本项未运行。'}]
    metrics = {}
    if validation:
        for key in sorted({x['output'] for x in validation}):
            subset = [x for x in validation if x['output'] == key]
            metrics[key] = {'baseline_rmse': rmse([x['baseline'] - x['expected'] for x in subset]),
                            'revised_rmse': rmse([x['revised'] - x['expected'] for x in subset])}
    result = {**result, 'rows': rows, 'rollbacks': rollbacks, 'checks': checks, 'metrics': metrics,
              'code_sha256': program['code_sha256'], 'source_sha256': source_sha256, 'completed_at': timestamp()}
    return result
