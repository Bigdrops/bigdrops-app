// Throwaway verification script for the Sidebar Design Lab. Deleted after use.
import { chromium } from 'playwright'
import fs from 'node:fs'

const OUT = '.sidebar-lab-harness/shots'
fs.mkdirSync(OUT, { recursive: true })

const VIEWPORTS = [
  { key: 'desktop', width: 1440, height: 900 },
  { key: 'tablet', width: 834, height: 1112 },
  { key: 'fold-open', width: 673, height: 900 },
  { key: 'fold-closed', width: 360, height: 780 },
  { key: 'mobile', width: 390, height: 844 },
]

const report = []

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text())
})
page.on('pageerror', (e) => errors.push(String(e)))

await page.goto('http://localhost:5199/', { waitUntil: 'networkidle' })
await page.waitForTimeout(800)

// The review chrome's viewport switcher buttons carry aria-pressed.
async function setViewport(label) {
  const btn = page.locator(`button[aria-label*="${label}"]`).first()
  await btn.click()
  await page.waitForTimeout(500)
}

for (const vp of VIEWPORTS) {
  await page.setViewportSize({ width: Math.max(vp.width, 900), height: vp.height })
  const labelMap = {
    desktop: 'Simulate a Desktop viewport',
    tablet: 'Simulate a Tablet viewport',
    'fold-open': 'Simulate a Fold open viewport',
    'fold-closed': 'Simulate a Fold closed viewport',
    mobile: 'Simulate a Mobile viewport',
  }
  await setViewport(labelMap[vp.key])
  await page.setViewportSize({ width: Math.max(vp.width + 40, 900), height: vp.height })

  const text = await page.locator('body').innerText()
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement
    return {
      scrollW: doc.scrollWidth,
      clientW: doc.clientWidth,
      horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
    }
  })

  const data = {
    viewport: vp.key,
    declaredWidth: vp.width,
    headerBadge: (text.match(/review|desktop|tablet|mobile|actual/i) || [])[0] || null,
    ...overflow,
  }
  report.push(data)

  await page.screenshot({ path: `${OUT}/${vp.key}.png`, fullPage: false })
}

fs.writeFileSync(`${OUT}/report.json`, JSON.stringify({ report, errors }, null, 2))

  // Interaction verification: open the mobile sheet, toggle a group, and select an item.
  await page.setViewportSize({ width: 390, height: 844 })
  await setViewport('Simulate a Mobile viewport')
  await page.locator('button[aria-label="Open navigation"]').evaluate((el) => el.click())
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/mobile-sheet-open.png`, fullPage: false })
  const groupBtn = page.locator('button[aria-expanded="true"]').first(); await groupBtn.evaluate((el) => el.click())
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${OUT}/mobile-group-collapsed.png`, fullPage: false })
  const invBtn = page.locator('button', { hasText: 'Invoices' }).first(); await invBtn.evaluate((el) => el.click())
  await page.waitForTimeout(200)
  await page.screenshot({ path: `${OUT}/mobile-sheet-dismissed.png`, fullPage: false })

console.log(JSON.stringify({ report, errors }, null, 2))

  // Verify desktop panel collapse / restore.
  await page.setViewportSize({ width: 1440, height: 900 })
  await setViewport('Simulate a Desktop viewport')
  await page.locator('button[aria-label="Hide navigation panel"]').first().click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/desktop-panel-hidden.png`, fullPage: false })
  await page.locator('button[aria-label="Show navigation panel"]').first().click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/desktop-panel-restored.png`, fullPage: false })

  
  // Verify account menu opens.
  await page.locator('button[aria-haspopup="menu"]').first().click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${OUT}/desktop-account-menu.png`, fullPage: false })

  await browser.close()


