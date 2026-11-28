"use strict";
onmessage = async event => {
  let stdout = '', stderr = '';
  const append = (key, line) => {
    if (key === 'out' && stdout.length < 20000) stdout += String(line).slice(0, 20000 - stdout.length) + '\n';
    if (key === 'err' && stderr.length < 12000) stderr += String(line).slice(0, 12000 - stderr.length) + '\n';
  };
  try {
    const { base, job } = event.data;
    postMessage({ type: 'progress', message: '正在加载本机 Python、NumPy 与 SciPy…' });
    importScripts(base + 'pyodide/pyodide.js');
    const py = await loadPyodide({ indexURL: base + 'pyodide/', stdout: line => append('out', line), stderr: line => append('err', line) });
    await py.loadPackage(['numpy', 'scipy']);
    const runner = await (await fetch(base + 'runner.py')).text();
    py.runPython(runner);
    py.globals.set('_harness_payload_json', JSON.stringify(job));
    postMessage({ type: 'progress', message: '正在实际执行基准、改进与退化计算…' });
    const raw = py.runPython('_harness_dumps(compute_job(_harness_loads(_harness_payload_json)), allow_nan=False)');
    const result = JSON.parse(raw);
    result.runtime.pyodide = py.version;
    result.runtime.engine = 'isolated WebAssembly Python';
    result.stdout = stdout; result.stderr = stderr;
    postMessage({ type: 'result', result });
  } catch (error) { postMessage({ type: 'error', message: String(error.message || error).slice(0, 10000), stdout, stderr }); }
};
