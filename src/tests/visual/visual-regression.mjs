#!/usr/bin/env node
/**
 * Responsive visual regression for the two BOUXRE surfaces:
 *   - Bolu chat workspace  (src/components/ai-assistant/chat)
 *   - Settings > System Logs (src/pages/settings/SystemLogsSettingsSection.tsx)
 *
 * Each surface is mounted in an isolated Vite harness (see vite.visual.config.js)
 * and screenshotted at the four viewport classes from AGENTS.md:
 * mobile/fold-closed, fold-open, tablet, desktop.
 *
 * Usage (from the repo root, run with Node - Playwright's browser launch
 * hangs under Bun on this host):
 *   node src/tests/visual/visual-regression.mjs            # compare
 *   node src/tests/visual/visual-regression.mjs --update   # (re)write baselines
 *   node src/tests/visual/visual-regression.mjs --surface=bolu
 *
 * Requires a system Chrome or Edge; Playwright's bundled browsers are not
 * needed (the installed `playwright` package is used as a library only).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

import { chromium } from 'playwright'
import { createServer } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(here, '../../..')

// Tailwind resolves its content globs from the process cwd; pin it to the repo.
process.chdir(projectRoot)

const BASELINE_DIR = path.join(here, 'baselines')
const OUTPUT_DIR = path.join(here, 'output')
const ACTUAL_DIR = path.join(OUTPUT_DIR, 'actual')
const PORT = 5198

const args = process.argv.slice(2)
const update = args.includes('--update')
const surfaceFilter = args.find((arg) => arg.startsWith('--surface='))?.split('=')[1] ?? null

const VIEWPORTS = [
  { id: 'fold-closed', label: 'Mobile / fold closed', width: 390, height: 844 },
  { id: 'fold-open', label: 'Fold open', width: 820, height: 1180 },
  { id: 'tablet', label: 'Tablet', width: 1180, height: 820 },
  { id: 'desktop', label: 'Desktop', width: 1440, height: 900 },
]

const SURFACES = ['bolu', 'system-logs'].filter((surface) => !surfaceFilter || surface === surfaceFilter)

const ANIMATION_KILLER = `
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
    caret-color: transparent !important;
  }
`

// Chromium's text rasterization can flip a few hundred edge pixels between
// runs with identical app state, so byte-equality is only the fast path.
// A screenshot still fails when more than MAX_DIFF_RATIO of its pixels differ
// by more than MAX_CHANNEL_DELTA on any channel (a real layout/text change is
// orders of magnitude larger than this noise).
const MAX_CHANNEL_DELTA = 24
const MAX_DIFF_RATIO = 0.0005

async function launchBrowser() {
  // Reuse an installed browser so no Playwright browser download is required.
  const attempts = [
    { channel: 'chrome', args: ['--hide-scrollbars', '--force-color-profile=srgb'] },
    { channel: 'msedge', args: ['--hide-scrollbars', '--force-color-profile=srgb'] },
    { args: ['--hide-scrollbars', '--force-color-profile=srgb'] },
  ]
  const failures = []
  for (const options of attempts) {
    try {
      return await chromium.launch(options)
    } catch (error) {
      failures.push(`${options.channel ?? 'bundled chromium'}: ${error.message.split('\n')[0]}`)
    }
  }
  throw new Error(`Could not launch a browser.\n${failures.join('\n')}`)
}

function rectOf(element) {
  if (!element) return null
  const { x, y, width, height, top, right, bottom, left } = element.getBoundingClientRect()
  return { x, y, width, height, top, right, bottom, left }
}

const browser = await launchBrowser()
const server = await createServer({
  configFile: path.join(here, 'vite.visual.config.js'),
  server: { port: PORT },
})
await server.listen()
const baseUrl = server.resolvedUrls?.local?.[0] ?? `http://localhost:${PORT}/`

fs.mkdirSync(BASELINE_DIR, { recursive: true })
fs.mkdirSync(ACTUAL_DIR, { recursive: true })

const results = []
let failed = false

try {
  for (const viewport of VIEWPORTS) {
    for (const surface of SURFACES) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
        colorScheme: 'light',
        reducedMotion: 'reduce',
        locale: 'en-GB',
        timezoneId: 'Africa/Lagos',
      })
      const page = await context.newPage()

      const pageErrors = []
      const consoleErrors = []
      page.on('pageerror', (error) => pageErrors.push(String(error)))
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text())
      })

      const url = new URL(baseUrl)
      url.searchParams.set('surface', surface)
      url.searchParams.set('viewport', viewport.id)

      const result = {
        surface,
        viewport: viewport.id,
        viewportLabel: viewport.label,
        width: viewport.width,
        height: viewport.height,
        url: url.toString(),
        screenshot: `${surface}-${viewport.id}.png`,
        baseline: 'n/a',
        layout: null,
        assertions: [],
        pageErrors,
        consoleErrors,
      }

      try {
        await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: 60_000 })
        await page.waitForSelector('html[data-visual-ready="true"]', { timeout: 60_000 })
        await page.addStyleTag({ content: ANIMATION_KILLER })
        await page.waitForTimeout(300)

        const layout = await page.evaluate((activeSurface) => {
          const doc = document.documentElement
          const body = document.body
          const visible = (element) => {
            if (!element) return false
            const rect = element.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0
          }
          const rect = (element) => {
            if (!element) return null
            const { x, y, width, height, top, right, bottom, left } = element.getBoundingClientRect()
            return { x, y, width, height, top, right, bottom, left }
          }
          const heading =
            activeSurface === 'system-logs'
              ? [...document.querySelectorAll('h2')].find((element) =>
                  (element.textContent ?? '').includes('System Diagnostic Logs'),
                ) ?? null
              : null
          const dialog =
            activeSurface === 'bolu'
              ? document.querySelector('[role="dialog"][aria-label="Bolu Assistant Workspace"]')
              : null
          const composer =
            activeSurface === 'bolu'
              ? [...document.querySelectorAll('textarea')].find(visible) ?? null
              : null
          const viewToggle = document.querySelector('[role="group"][aria-label="Log view"]')
          const search = document.querySelector('input[type="text"]')

          return {
            viewport: { width: window.innerWidth, height: window.innerHeight },
            documentOverflowX: Math.max(0, doc.scrollWidth - doc.clientWidth),
            bodyOverflowX: Math.max(0, body.scrollWidth - body.clientWidth),
            dialog: rect(dialog),
            composer: rect(composer),
            heading: rect(heading),
            viewToggle: rect(viewToggle),
            search: rect(search),
            logCards: document.querySelectorAll('[class*="rounded-xl"][class*="border-bd-border"]').length,
          }
        }, surface)

        result.layout = layout

        const assert = (name, condition, detail) => {
          result.assertions.push({ name, pass: Boolean(condition), detail })
          if (!condition) failed = true
        }

        assert('no horizontal document overflow', layout.documentOverflowX <= 1, `overflowX=${layout.documentOverflowX}px`)
        assert('no horizontal body overflow', layout.bodyOverflowX <= 1, `overflowX=${layout.bodyOverflowX}px`)
        assert('no uncaught page errors', pageErrors.length === 0, pageErrors.join(' | ') || 'none')

        if (surface === 'bolu') {
          assert('Bolu workspace dialog rendered', Boolean(layout.dialog), 'role=dialog[name="Bolu Assistant Workspace"]')
          if (layout.dialog) {
            assert(
              'workspace covers the viewport',
              layout.dialog.width >= layout.viewport.width - 1 && layout.dialog.height >= layout.viewport.height - 1,
              `${Math.round(layout.dialog.width)}x${Math.round(layout.dialog.height)} in ${layout.viewport.width}x${layout.viewport.height}`,
            )
          }
          assert('composer textarea visible inside the viewport', Boolean(layout.composer) && layout.composer.bottom <= layout.viewport.height + 1, layout.composer ? `bottom=${Math.round(layout.composer.bottom)} of ${layout.viewport.height}` : 'missing')
        } else {
          assert('System Logs heading rendered', Boolean(layout.heading), 'h2 "System Diagnostic Logs"')
          assert('log view toggle rendered', Boolean(layout.viewToggle), 'role=group[name="Log view"]')
          assert('log search input rendered for seeded entries', Boolean(layout.search), 'input[type=text]')
        }

        const screenshot = await page.screenshot({
          fullPage: surface === 'system-logs',
          animations: 'disabled',
          scale: 'css',
        })

        const actualPath = path.join(ACTUAL_DIR, result.screenshot)
        fs.writeFileSync(actualPath, screenshot)
        result.sha256 = createHash('sha256').update(screenshot).digest('hex')

        const baselinePath = path.join(BASELINE_DIR, result.screenshot)
        if (update) {
          fs.writeFileSync(baselinePath, screenshot)
          result.baseline = 'updated'
        } else if (!fs.existsSync(baselinePath)) {
          result.baseline = 'missing'
          failed = true
        } else {
          const baseline = fs.readFileSync(baselinePath)
          if (screenshot.equals(baseline)) {
            result.baseline = 'match'
          } else {
            // Decode both PNGs in the page and count meaningfully different
            // pixels, so rasterization noise does not fail the run.
            const diff = await page.evaluate(
              async ({ baselineB64, actualB64, maxDelta }) => {
                const toBitmap = async (b64) => {
                  const bytes = Uint8Array.from(atob(b64), (char) => char.charCodeAt(0))
                  return createImageBitmap(new Blob([bytes], { type: 'image/png' }))
                }
                const [before, after] = await Promise.all([
                  toBitmap(baselineB64),
                  toBitmap(actualB64),
                ])
                if (before.width !== after.width || before.height !== after.height) {
                  return { widthMismatch: true, count: 0, total: 0 }
                }
                const canvas = document.createElement('canvas')
                canvas.width = before.width
                canvas.height = before.height
                const context = canvas.getContext('2d', { willReadFrequently: true })
                context.drawImage(before, 0, 0)
                const beforeData = context.getImageData(0, 0, canvas.width, canvas.height).data
                context.clearRect(0, 0, canvas.width, canvas.height)
                context.drawImage(after, 0, 0)
                const afterData = context.getImageData(0, 0, canvas.width, canvas.height).data
                let count = 0
                for (let index = 0; index < beforeData.length; index += 4) {
                  if (
                    Math.abs(beforeData[index] - afterData[index]) > maxDelta ||
                    Math.abs(beforeData[index + 1] - afterData[index + 1]) > maxDelta ||
                    Math.abs(beforeData[index + 2] - afterData[index + 2]) > maxDelta ||
                    Math.abs(beforeData[index + 3] - afterData[index + 3]) > maxDelta
                  ) {
                    count += 1
                  }
                }
                return { widthMismatch: false, count, total: before.width * before.height }
              },
              {
                baselineB64: baseline.toString('base64'),
                actualB64: screenshot.toString('base64'),
                maxDelta: MAX_CHANNEL_DELTA,
              },
            )
            const allowed = Math.ceil(diff.total * MAX_DIFF_RATIO)
            result.diffPixels = diff.count
            result.allowedDiffPixels = allowed
            if (!diff.widthMismatch && diff.count <= allowed) {
              result.baseline = 'match-within-tolerance'
            } else {
              result.baseline = 'diff'
              failed = true
            }
          }
        }
      } catch (error) {
        result.baseline = 'error'
        result.error = error.message
        failed = true
      } finally {
        await context.close()
      }

      results.push(result)
      const passed = ['match', 'match-within-tolerance', 'updated'].includes(result.baseline)
      const status = passed ? 'PASS' : 'FAIL'
      console.log(`${status}  ${surface.padEnd(11)} ${viewport.id.padEnd(11)} ${result.baseline}`)
      if (result.baseline === 'match-within-tolerance') {
        console.log(`        tolerated ${result.diffPixels} differing pixels (allowed ${result.allowedDiffPixels})`)
      }
      for (const assertion of result.assertions.filter((entry) => !entry.pass)) {
        console.log(`        assertion failed: ${assertion.name} (${assertion.detail})`)
      }
      if (result.error) console.log(`        error: ${result.error}`)
    }
  }
} finally {
  await browser.close()
  await server.close()
}

const report = {
  generatedAt: new Date().toISOString(),
  browser: 'system Chrome/Edge via playwright library',
  viewports: VIEWPORTS,
  update,
  failed,
  results,
}
fs.mkdirSync(OUTPUT_DIR, { recursive: true })
fs.writeFileSync(path.join(OUTPUT_DIR, 'report.json'), JSON.stringify(report, null, 2))

console.log(`\nReport: ${path.relative(projectRoot, path.join(OUTPUT_DIR, 'report.json'))}`)
console.log(update ? 'Baselines updated.' : failed ? 'Visual regression FAILED.' : 'Visual regression passed.')

process.exitCode = failed ? 1 : 0
