# Responsive visual regression (Bolu chat + System Logs)

Automated screenshots of the two surfaces at the four viewport classes from
`AGENTS.md`: mobile / fold closed, fold open, tablet and desktop.

| Surface | Mounted component |
| --- | --- |
| `bolu` | `src/components/ai-assistant/chat/BoluChatWorkspace.tsx` (open overlay) |
| `system-logs` | `src/pages/settings/SystemLogsSettingsSection.tsx` |

## How it works

- `vite.visual.config.js` starts an isolated Vite root at this folder.
- `harness-main.tsx` renders the **real** production components. Only modules
  that would touch the network, auth, or persisted state are replaced through
  Vite aliases (`mocks/`): Supabase, the Bolu provider API, the conversation and
  thread hooks, tenant authorization, feedback toasts and the error registry.
- `visual-regression.mjs` launches an installed Chrome/Edge through the
  already-installed `playwright` library (no browser download), screenshots
  each surface × viewport, and compares against committed baselines: byte
  equality is the fast path, otherwise a pixel diff with a small tolerance
  (0.05% of pixels, per-channel delta 24) absorbs Chromium rasterization noise.
- Each screenshot also carries layout assertions: no horizontal document/body
  overflow, no uncaught page errors, the Bolu workspace covers the viewport with
  a visible composer, and the System Logs heading, view toggle and search input
  render.

Viewports: fold-closed `390x844`, fold-open `820x1180`, tablet `1180x820`,
desktop `1440x900` (device scale 1, light scheme, `en-GB`, `Africa/Lagos`,
reduced motion, animations disabled before capture).

## Run

From the repository root, with **Node** (Playwright's Chrome launch hangs under
Bun on this host, verified: it times out after 180 s per browser channel):

```sh
node src/tests/visual/visual-regression.mjs --update   # first run / accept changes
node src/tests/visual/visual-regression.mjs            # compare against baselines
node src/tests/visual/visual-regression.mjs --surface=bolu
```

Exit code is `1` when a baseline is missing/differs or a layout assertion fails.

Outputs:

- `baselines/<surface>-<viewport>.png` - committed references.
- `output/actual/<surface>-<viewport>.png` - last capture.
- `output/report.json` - per-shot metrics (overflow, key element rects,
  sha256, page/console errors, assertion results).

## Scripts

Added to `package.json`:

```json
"test:visual": "node src/tests/visual/visual-regression.mjs",
"test:visual:update": "node src/tests/visual/visual-regression.mjs --update"
```

Capture output (`src/tests/visual/output/`) is ignored in `.gitignore`; the
baselines stay tracked.

## Limitations

- Comparison tolerates a small amount of antialiasing noise, but is still only
  meaningful on the same OS, Chrome/Edge version and font stack that produced
  the baselines; a browser update can legitimately require `--update`.
- The harness mocks data hooks, so it regresses layout/visuals of the shells,
  not live conversation behaviour.
- Concurrent edits to the Bolu chat or Settings files are picked up on every
  run; if another agent leaves a file mid-edit the harness can fail to compile.
- Not wired into CI: this repo's CI/deployment configuration is out of scope
  for this task.
