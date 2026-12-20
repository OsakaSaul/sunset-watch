# Parity test inputs (row 5993, 2026-12-20)

The five fixed inputs every tool in docs/parity-2026-12-20.md was given.

| Input | What | Planted problems |
| --- | --- | --- |
| a | `a-snippet/enrich.js`, `a-snippet/enrich.py` | Proxycurl (shut down 2025), Clearbit Logo API (ended 2025-12), OpenAI `gpt-4o`, Stripe `apiVersion` 2019-12-03 |
| b | `b-deps/` package.json + package-lock.json (95 packages, real transitive tree), requirements.txt, .nvmrc 16, .python-version 3.7 | Node 16 and Python 3.7 end of life, `request` deprecated, lodash 4.17.15 (CVE-2020-8203, CVE-2021-23337), Django 2.2 end of life, requests 2.19.1 and urllib3 1.24.1 and PyYAML 5.3.1 with CVEs |
| c | `c-sbom.cdx.json` CycloneDX 1.5 | the same packages plus jquery 1.12.4 and log4j-core 2.14.1 (CVE-2021-44228, on the CISA KEV list) |
| d | https://github.com/request/request | archived repo of a deprecated package, old dependency pins |
| e | https://getbootstrap.com/docs/3.4/ | Bootstrap 3.4 (end of life 2019) and jQuery 1.12.4 on a live public page |
