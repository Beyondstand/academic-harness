Academic Harness 0.6 paper checks
Install software/requirements.txt. Unit suite: python -B tests/paper/test_paper.py
Start software/app.py --no-browser --port 51297 and tests/paper/mock_model.py (port51298).
Install Playwright in your QA environment. Browser checks require Edge (Windows).
node tests/paper/browser_demo.js http://127.0.0.1:51297
node tests/paper/browser_flow.js http://127.0.0.1:51297
node tests/paper/compute_isolation.js http://127.0.0.1:51297
For independent replay: install NumPy/SciPy, then python tests/paper/replay_export.py.
Fixture model verifies protocol and state handling; it does not assess real LLM research quality.
The bundled PDF is synthetic. Do not call it an independently reproduced real study.
