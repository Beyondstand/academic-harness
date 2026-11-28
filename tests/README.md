# Verification

Install software/requirements.txt into the test Python environment. From the repository root:

```text
python -B tests/privacy_checks.py
python -B tests/reader_checks.py
python -B tests/reader_http_checks.py
node tests/search_checks.js
python -B tests/api_smoke.py
python -B tests/studio_smoke.py --docs-out scratch/reports --live-crossref
```

Browser checks need Node.js, Playwright and Microsoft Edge: `node tests/search_layout_browser.js`, `node tests/reader_browser.js` and `node tests/browser_smoke.js`. An optional executable path tests the Windows release. HARNESS_PYTHON can select the source interpreter; PLAYWRIGHT_MODULE can select a preinstalled Playwright module. Reader fixtures are synthetic. Mock models verify routing, protection and selected-only requests, not real translation quality. Tests may write their own fixtures, downloaded reports, screenshots and runtime caches; this is separate from application storage.
