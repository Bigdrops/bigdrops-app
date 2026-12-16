# Indra Feasibility Audit

Date: 2026-12-16
HEAD: `36a0788335e031d86ba9dcaf9a3e01d00da06c1`

`git status --short` at audit start:

```text
 M docs/integrations/cloudzyro-deployment.md
 M scripts/cloudzyro-deploy.cjs
 M src/components/document-peek/use-document-peek.ts
?? .peek-lab-harness/
?? .perch/mcp.json.bak
?? .sidebar-lab-harness/cache/
?? .sidebar-lab-harness/shots/
?? .vercelignore
?? build_file.py
?? components.json.bak-20261208
?? src/components/document-peek/peek-haptics.ts
?? src/components/document-peek/press-hold.ts
?? src/tests/critical/cloudzyroDeploy.test.js
?? src/tests/critical/documentPeekHold.test.js
?? write_file.js
```

Scope: Part A only (research, fit, and bounded scratch test). No product code, tests, migrations, Cloudzyro/Vercel settings, installs into the project, commits, pushes, deploys, database writes, or `bun run build`. All research URLs were retrieved on 2026-12-16. Scratch environment was created at `%TEMP%\indra-audit` and deleted after the audit.

## A1. Claim Table

| Claim | Primary source (retrieved 2026-12-16) | Finding | Status |
| :--- | :--- | :--- | :--- |
| Indra code licence is Apache 2.0 | `https://raw.githubusercontent.com/datalab-to/indra/main/README.md`; `https://pypi.org/project/indra-ocr/` | README licence section gives Apache 2.0. PyPI metadata also states Apache 2.0. | VERIFIED |
| Indra Tiny weights licence is Apache 2.0 | `https://huggingface.co/datalab-to/indra-tiny` | Tiny model repository is tagged Apache 2.0. | VERIFIED |
| Indra Tiny weights are 975 KB | `https://huggingface.co/datalab-to/indra-tiny` | File listing gives 6 ONNX files totalling 975 KB (about 838 KB gzipped with metadata). | VERIFIED |
| Full Indra weights are about 114 MB | `https://raw.githubusercontent.com/datalab-to/indra/main/MODEL_CARD.md`; `https://www.datalab.to/indra-tiny`; `https://raw.githubusercontent.com/datalab-to/indra/main/README.md`; `https://pypi.org/project/indra-ocr/` | MODEL_CARD and the Indra Tiny page state about 114 MB. README/PyPI quickstart state the default first-run download is about 76 MB. The primary sources give different figures. | CONTRADICTED |
| Indra Tiny supports printed Latin-script OCR only | `https://raw.githubusercontent.com/datalab-to/indra/main/README.md`; `https://www.datalab.to/indra-tiny` | Tiny model is described as printed Latin-script OCR; no handwriting, math, or non-Latin OCR. | VERIFIED |
| Full Indra supports handwriting and 80+ languages | `https://raw.githubusercontent.com/datalab-to/indra/main/README.md`; `https://www.datalab.to/blog/indra-ocr-1-1`; `https://raw.githubusercontent.com/datalab-to/indra/main/MODEL_CARD.md` | Full model covers 80+ languages. Handwriting support is present but weak (25.2% on OmniParseBench in the 1.1 blog post). | VERIFIED (limited handwriting quality) |
| A native TypeScript or JavaScript package exists | `https://api.github.com/repos/datalab-to/indra/git/trees/main?recursive=1`; `https://registry.npmjs.org/indra-ocr`; `https://registry.npmjs.org/-/v1/search?text=indra-ocr` | The official repo tree is Python only. The `indra-ocr` npm name returns 404. npm search lists only third-party packages, including `@ryancasas/indra-ocr-wasm`, `ppu-indra-ocr`, and `@ducng99/indra-ocr-js`. There is no official Datalab TypeScript/JavaScript package. | VERIFIED (no official package; third-party wrappers exist) |
| Browser demo runtime and download size | `https://www.datalab.to/indra-tiny` and demo source (`_app/immutable/workers/worker-*.js`, page node) | Demo runs ONNX Runtime Web 1.31.1 in a Web Worker as single-thread WASM (`numThreads=1`, `wasm.proxy=false`) with `tiny-v1` models. First run downloads libraries plus models, described as about 16 MB once. | VERIFIED |
| Browser path processes documents locally, with no upload call | `https://www.datalab.to/indra-tiny` and demo source | Page text says "The file is read in this tab. Nothing is uploaded." Source reads the file in the tab, fetches PDF rendering support locally, posts image bytes to the worker with `postMessage`, and `fetch` is used only for GET of model/runtime files and sample images. No POST, FormData, or XMLHttpRequest document-upload path was found. | VERIFIED |
| Table output returns structured cells or only markdown/HTML | `https://raw.githubusercontent.com/datalab-to/indra/main/README.md`; repo files `indra_ocr/layout_post.py:123-265`, `indra_ocr/table_rel.py:285,542-546`, `pipeline.py:310-329`; demo worker/page source | Markdown embeds HTML tables with `<tr>`, `<td>`, `rowspan`, and `colspan`. `Page` fields are `lines`, `timings`, `markdown`, `source`, `note`, `blocks`, `rotation`, `skew`, `vertical`; there is no cell matrix. The browser worker returns table blocks with `html` and `markdown`, not a cell grid. | VERIFIED (HTML/markdown only; no structured cell matrix) |

Licence note for full weights: `https://huggingface.co/datalab-to/indra-ocr` and MODEL_CARD identify full/default weights as modified OpenRAIL-M, not Apache 2.0. README/PyPI mention a startup threshold under $20M, while MODEL_CARD and the Hugging Face model card say under $5M, and the licence prohibits competing with the Datalab API. This conflicts with the code and Tiny licence and is recorded here because it affects the fit assessment.

## A2. Fit Against Bolu

| Area | Assessment | Evidence |
| :--- | :--- | :--- |
| Browser embedding in React 19 and Vite | Technically feasible only with custom integration. There is no official TS/JS package; the demo uses a SvelteKit Web Worker plus `onnxruntime-web` and static model files. Vite can bundle a worker and ONNX Runtime WASM, but model assets and runtime configuration must be self-hosted. First load is about 16 MB; Tiny models are 975 KB raw. | A1 npm/repo/tree findings; demo worker uses `onnxruntime-web` 1.31.1 with `numThreads=1` and local GET for model files. |
| Memory and CPU on a mid-range Android phone | UNVERIFIED and risky. The official demo forces a single WASM thread. No mobile benchmark was found. The bounded test did not run, so inference time and memory on a phone are not measured. Camera photos are usually larger and noisier than the printed sample, which can raise detect/recognize cost. | Demo source (`numThreads=1`); A3 blocked (below). |
| Behaviour on PDFs versus phone photos | PDFs are rendered in the browser by the demo and then parsed as images, so printed PDF tables are the best-fit case. Tiny handles printed Latin text only, so handwritten phone photos, math, and non-Latin documents are out of scope. Full Indra covers handwriting and 80+ languages but has weak handwriting accuracy (25.2% OmniParseBench), is 76-114 MB, and has the full-weight licence limits. | A1 runtime/language/size findings; `https://www.datalab.to/indra-tiny`; 1.1 blog post. |
| Output format and existing table parser | Not directly consumable. Output is markdown with embedded HTML `<table>` cells and `rowspan`/`colspan`; the existing Bolu parser `parseMarkdownCommercialTable` requires a pipe-delimited table with description, quantity, unit price, and amount columns (`src/lib/ai-assistant/bolu-commercial-language.ts:329-380`). An adapter would have to parse HTML rows/spans, map headers, and handle tables without a price column. The RFQ-shape test in the Bolu weakness audit shows that gap matters even before OCR. | A1 table-output finding; `bolu-commercial-language.ts:329-380`; `docs/reports/bolu-audit/2026-12-16-bolu-weakness-audit.md` Part B7. |
| Licence compatibility with a commercial product | Tiny and code are Apache 2.0 and commercially usable with notice/attribution obligations. Full/default weights are modified OpenRAIL-M: revenue threshold wording conflicts ($5M vs $20M), and use competing with the Datalab API is restricted. Do not use full weights without resolving those terms; Tiny avoids the OpenRAIL-M limits but is printed-Latin-only. | A1 licence rows and licence note; `https://raw.githubusercontent.com/datalab-to/indra/main/README.md`; `https://huggingface.co/datalab-to/indra-ocr`. |

Conclusion for A2: Indra Tiny is technically embeddable with custom worker and HTML-table adaptation, but it does not fit Bolu's full document need (no handwriting or non-Latin; no structured cell matrix; no mobile performance evidence; no official npm package). Defer adoption until there is a printed-document requirement and a real Android benchmark, or use a different OCR service for photos/handwriting. Full Indra is a poor phone-side fit and carries licence restrictions.

## A3. Bounded Test

Sample supplied: `%TEMP%\indra-audit\sample.png` (31,657 bytes), a self-created printed RFQ table image with expected columns S/N, Description, Unit, Qty, Unit Price, and Amount, and 5 expected rows. No sample was committed.

Test setup:
1. Created a scratch Python 3.12 virtual environment at `%TEMP%\indra-audit\venv` outside the repository.
2. Tried `pip install "indra-ocr==1.3.1"` twice with settings that kept all files inside the scratch folder.
3. First attempt timed out after 295 s. Second attempt with `--timeout 180 --retries 5` stalled while downloading `onnxruntime-1.32.0-cp312-cp312-win_amd64.whl` (16.7 MB) and was stopped after more than 15 minutes. The first attempt ended with `ReadTimeoutError: HTTPSConnectionPool(host='files.pythonhosted.org', port=443): Read timed out.`

Result: **A3 NOT RUN (blocked)**. No Indra rows were found or measured, so wrong-cell count and elapsed time are unavailable. This is an environment/package-download block, not an Indra accuracy verdict. The sample and virtual environment were deleted. `%TEMP%\indra-audit` was confirmed removed.

## Final Status

**Blocked** - A1 research and A2 fit assessment are complete, but A3 could not run because `indra-ocr==1.3.1` package installation failed/stalled twice with a read timeout from `files.pythonhosted.org`; therefore no accuracy, row count, wrong-cell count, or timing result exists. No repository files were changed except this new report, and the scratch environment was deleted.
