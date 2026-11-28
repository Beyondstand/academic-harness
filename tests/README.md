# Verification

Install software/requirements.txt into the Python environment first. From the repository root:

```text
python -B tests/privacy_checks.py
python -B tests/api_smoke_v03.py
python -B tests/studio_smoke_v03.py --docs-out scratch/reports --live-crossref
```

The browser smoke check needs Node.js, Playwright and Microsoft Edge: `node tests/browser_smoke_v03.js`. An optional executable path tests the Windows release. Mock models validate routing and constraints, not generation quality. Live Crossref is used only when explicitly selected. Tests may write their own inputs, downloaded reports and runtime caches in test directories; these are separate from application storage.
