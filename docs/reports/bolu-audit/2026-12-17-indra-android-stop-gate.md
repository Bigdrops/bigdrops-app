# Indra Tiny on-device Android reading: Step 0 stop-gate report

Date: 2026-12-17. Status: **Blocked at Step 0 (licence passes; Kotlin portability
fails the "clean scoped build" test)**. No product code, Gradle change, model
binary, `NOTICE` entry, `api/` route, database write, commit, push, deploy, or
`bun run build` was performed for this task. Git was used only for
`git rev-parse HEAD` (`e9ba1275cf20ff076fe13ff56539aff58bccdef0`) and
`git status --short`.

## Step 0 findings

### Android project inspection

| Item | Finding |
| :-- | :-- |
| Gradle | `android/app/build.gradle`, `android/variables.gradle`, Capacitor 8 Gradle project. No ONNX Runtime dependency. |
| SDK levels | `minSdkVersion = 24`, `compileSdkVersion = 36`, `targetSdkVersion = 36`. |
| ABIs | `abiFilters "arm64-v8a"` only. No ABI splits configured. |
| Plugin registration | Java `MainActivity.java` calls `registerPlugin(...)` for six Java plugins. No Indra plugin present. |
| Kotlin | No `kotlin-android` plugin applied. `android/build.gradle` only has a conditional `kotlinOptions` block if that plugin exists. A Kotlin plugin would require new Gradle classpath/plugin wiring. |
| Native build | `src/main/cpp/CMakeLists.txt` compiles the existing llama.cpp-style local AI library, not OCR. |
| Runtime assets | No ONNX, WASM or Indra model files under `android/app/src/main/assets/` outside the copied web `public/` folder. `public/` and `src/assets/` contain no Indra/ONNX/WASM files. `onnxruntime-web` is not in `package.json`. |

### Licence verification (passes)

- `datalab-to/indra` code licence: **Apache 2.0** — verified from
  `https://raw.githubusercontent.com/datalab-to/indra/main/LICENSE`.
- `datalab-to/indra-tiny` tag `v1` weights/configs: **Apache 2.0** — confirmed from
  the model repository licence metadata and the 1.3.1 changelog (the `v1` tag's
  eight files are byte-identical to the earlier `tiny-v1` tag).
- ONNX Runtime licence: **MIT** — verified from
  `https://raw.githubusercontent.com/microsoft/onnxruntime/main/LICENSE`.
- The runtime/preprocessing code is the Apache 2.0 `indra_ocr` Python package,
  so a derivative Kotlin port is licence-compatible **if** attribution/NOTICE
  obligations are met.

### Portability gap (stop condition)

`datalab-to/indra-tiny@v1` contains only eight files: six ONNX graphs plus
`meta.json` and `table_verify.json`. It does **not** contain the OpenCV/NumPy
pre- and post-processing. That code lives in the `indra_ocr` Python package:

| File | Bytes | Role in the required path |
| :-- | --: | :-- |
| `indra_ocr/pipeline.py` | 85,635 | Orchestrates the full page pipeline and timing |
| `indra_ocr/document.py` | 38,862 | Page assembly, markdown and blocks |
| `indra_ocr/table_rel.py` | 26,254 | Table cell relations / spanning cells |
| `indra_ocr/layout_post.py` | 14,645 | Layout block post-processing |
| `indra_ocr/order_post.py` | 12,830 | Reading order |
| `indra_ocr/table_verify.py` | 11,300 | Table verification |
| `indra_ocr/vocab.py` | 11,294 | Recognition vocabulary |
| `indra_ocr/rot_gate.py` | 8,279 | Rotation gate |
| `indra_ocr/rec_preproc.py` | 6,586 | Recognizer preprocessing |
| `indra_ocr/det_post.py` | 5,888 | Detection post-processing |
| `indra_ocr/ctc.py` | 2,987 | CTC decoding |

Accurate Kotlin parity for `det -> orient -> rec -> order -> tsr_split ->
tsr_rel -> table_verify` therefore requires reproducing text detection
post-processing, rotation/skew correction, line masking and recognizer
preprocessing, CTC decoding with the shipped vocabulary, layout classification
and reading-order post-processing, table-grid splitting, cell relation/merging,
and markdown assembly. This is roughly a quarter-megabyte of Python with
OpenCV/NumPy semantics, no ready-made Kotlin/Java reference, and no parity test
vectors in the weights repository. It exceeds a clean scoped build, so the
second Step 0 stop condition is triggered.

No model binaries were bundled and no speculative Kotlin inference code was
written.

### Asset sizes measured (not added to the repository)

Downloaded read-only to `%TEMP%\indra-licence-check`, measured, then deleted:

| File | Uncompressed bytes |
| :-- | --: |
| `det.onnx` | 114,083 |
| `rec.onnx` | 298,242 |
| `order.onnx` | 279,738 |
| `orient.onnx` | 60,475 |
| `tsr_split.onnx` | 78,808 |
| `tsr_rel.onnx` | 143,693 |
| `meta.json` | 20,799 |
| `table_verify.json` | 6,407 |
| **Total** | **1,002,245 bytes ≈ 0.96 MiB** |

APK impact would be these ~0.96 MiB plus the ONNX Runtime Android native libraries
(not measured, not added). Git bloat is modest for the models but real for the
AAR binaries: a decision is needed between Git LFS, a build-time copy task, or
vendoring. The repository has no root `NOTICE` file; a new one would be required
if the port proceeds.

## Proposed implementation plan (not executed)

1. **Choose the porting strategy first.** Preferred: port the preprocessing in
   small, testable stages behind a Kotlin `IndraPipeline`, starting with
   `det_post` + `rec_preproc` + `ctc` + `vocab`, adding one stage at a time with
   golden-vector parity tests generated from the Apache 2.0 Python package on
   synthetic printed tables (never on client photos). Alternative: compile a
   shared C++ preprocessing layer through JNI; or use an Android OCR SDK instead
   of porting Indra.
2. **Native seam only after parity.** Add Kotlin Android plugin and ONNX Runtime
   Android AAR for `arm64-v8a`, configure `noCompress` for `.onnx`, place the
   eight Tiny files under `android/app/src/main/assets/models/indra-tiny/`, and
   register `IndraOcrPlugin` in `MainActivity.java`. Implement
   `scanImage({ uri | path | base64Ref })` and `cancel({ jobId })` on a background
   dispatcher, honour EXIF orientation, downscale with bounded `inSampleSize`,
   and delete temp copies on completion/cancel/error. Add a root `NOTICE` with
   Apache 2.0 and MIT attribution.
3. **Deterministic TypeScript seam (independent of the native port).** Add
   `IndraScanResult`, `IndraBridge` with lazy `registerPlugin` gated by
   `isAndroidNative()`, JPG/PNG/WebP-only validation, and the PDF rejection
   message. Add `tableRows.ts` with `rowspan`/`colspan` expansion, conservative
   combined-cell splitting that preserves `rawCell` and flags `needsReview`, and
   no amount computation.
4. **Android-only UI and confirmation handoff.** Gate attach UI and cards behind
   `isAndroidNative()`; use `URL.createObjectURL` thumbnails with revoke on
   remove/unmount; render editable confirmation rows and a direct
   `DraftProposal` handoff mirroring `applyDecisionCardPatch`, keeping
   `missing_price` rows and Gate 1 blocking intact.
5. **Tests and verification.** `tableRows` synthetic fixtures modelling 27 + 17
   rows, gating/PDF/object-URL tests, Phase 1/2/3 Bolu suites, `bun run audit:load`,
   `bun run typecheck`. Gradle compilation and on-device checks require an SDK or
   phone and were not run here.

## Required next decision

Approve or reject the parity-first porting plan above. Until that decision and a
complete preprocessing port exist, the Android-only on-device feature cannot be
implemented without shipping inaccurate inference. No binaries or inference code
should be added in the meantime.

### Deployment targets (for when the work is approved)

- **Android APK rebuild is required** for the native plugin and assets.
- **Vercel deploy only if the shared React chat bundle changes**; the feature
  itself stays hidden on web.
- This report records no Cloudzyro behaviour. No Gradle build, device run, WebView
  or native memory measurement, or airplane-mode test was executed here.
