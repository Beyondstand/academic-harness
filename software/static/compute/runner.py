"""The same prediction runner is shipped in exported CPython projects.

Only inputs and calibration rows enter prediction calls. Reference outputs stay
outside the browser worker and are compared by the application after execution.
"""
import copy as _harness_copy
import json as _harness_json
import math as _harness_math
import platform as _harness_platform
import time as _harness_time

_harness_loads = _harness_json.loads
_harness_dumps = _harness_json.dumps


def _harness_outputs(value):
    if not isinstance(value, dict) or not value or len(value) > 100:
        raise ValueError('Predictors must return a non-empty dictionary of numeric outputs.')
    result = {}
    for key, number in value.items():
        if not isinstance(key, str) or len(key) > 80 or isinstance(number, bool):
            raise ValueError('Invalid output name/value.')
        number = float(number)
        if not _harness_math.isfinite(number):
            raise ValueError('Prediction produced NaN or infinity.')
        result[key] = number
    return result


def compute_job(job):
    import numpy
    import scipy
    start = _harness_time.perf_counter()
    scope = {'__name__': 'generated_model'}
    exec(compile(job['code'], 'model.py', 'exec'), scope)
    baseline, revised = scope.get('baseline'), scope.get('revised')
    if not callable(baseline) or not callable(revised):
        raise ValueError('Code must define baseline(inputs) and revised(inputs, parameters).')
    parameters = _harness_copy.deepcopy(job.get('default_parameters', {}))
    fit = scope.get('fit')
    if job.get('training') and callable(fit):
        fitted = fit(_harness_copy.deepcopy(job['training']))
        if not isinstance(fitted, dict): raise ValueError('fit(training) must return a parameter dictionary.')
        parameters.update(fitted)
    # Round-trip also rejects non-serializable fitted objects and non-finite values.
    parameters = _harness_loads(_harness_dumps(parameters, allow_nan=False))
    rows = []
    for case in job['cases']:
        inputs = case['inputs']
        original = _harness_outputs(baseline(_harness_copy.deepcopy(inputs)))
        changed = _harness_outputs(revised(_harness_copy.deepcopy(inputs), _harness_copy.deepcopy(parameters)))
        reverted = None
        if job.get('rollback_parameters') is not None:
            rollback = dict(parameters)
            rollback.update(job['rollback_parameters'])
            reverted = _harness_outputs(revised(_harness_copy.deepcopy(inputs), _harness_copy.deepcopy(rollback)))
        rows.append({'id': case['id'], 'baseline': original, 'revised': changed, 'rollback': reverted})
    return {'parameters': parameters, 'predictions': rows,
            'runtime': {'python': _harness_platform.python_version(), 'numpy': numpy.__version__,
                        'scipy': scipy.__version__, 'platform': _harness_platform.platform()},
            'elapsed_seconds': _harness_time.perf_counter() - start}
