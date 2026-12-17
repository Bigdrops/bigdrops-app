import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve('.')

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8')
}

test('error toast Logs action navigates in-app and records the originating route', () => {
  const feedback = read('src/lib/feedback.ts')
  assert.doesNotMatch(feedback, /window\.location\.href\s*=\s*['"]\/settings\?section=system-logs/, 'toast Logs must not hard-reload')
  assert.match(feedback, /navigateInApp\(\s*SYSTEM_LOGS_PATH/, 'toast Logs must use the SPA navigation bridge')
  assert.match(feedback, /state:\s*\{\s*from\s*\}/, 'toast Logs must record the originating route in navigation state')
  assert.match(feedback, /window\.location\.pathname === '\/settings' &&\s*new URLSearchParams\(window\.location\.search\)\.get\('section'\) === 'system-logs'/, 'toast Logs must skip duplicate navigation on the Logs route')
  assert.match(feedback, /const SYSTEM_LOGS_PATH = '\/settings\?section=system-logs'/)

  const app = read('src/App.tsx')
  assert.match(app, /registerAppNavigator\(navigate\)/, 'App must register the router navigator inside BrowserRouter')
  assert.match(app, /<AppNavigationBridge \/>/, 'App must mount the navigation bridge inside BrowserRouter')
})

test('Settings - Logs Back pops to the previous in-app route with Settings root fallback', () => {
  const settings = read('src/pages/Settings.tsx')
  assert.match(settings, /const handleLogsBack = \(\) => \{/)
  assert.match(settings, /const from = \(location\.state as \{ from\?: unknown \} \| null\)\?\.from/)
  assert.match(settings, /if \(typeof from === 'string' && from\.length > 0 && historyIndex > 0\) \{\s*navigate\(-1\)/)
  assert.match(settings, /setActive\(null\)\s*navigate\('\/settings', \{ replace: true \}\)/)
  assert.match(settings, /backAriaLabel=\{active === 'system-logs' \? 'Back' : undefined\}/)
  assert.match(settings, /active === 'system-logs' \? onLogsBack : undefined/, 'system-logs header Back uses handleLogsBack even without a section URL param')
  assert.match(settings, /onLogsBack=\{handleLogsBack\}/)
  assert.match(settings, /active === 'system-logs' \? onLogsBack : undefined/)
  assert.match(settings, /else if \(!sectionParam\) \{\s*setActive\(null\)/)

  const shell = read('src/components/settings/SettingsShell.tsx')
  assert.match(shell, /backAriaLabel\?: string/)
  assert.match(shell, /aria-label=\{backAriaLabel \?\?/)
})

test('Android hardware Back handles Settings - Logs with exact previous route and direct-entry fallback', () => {
  const backHandler = read('src/components/app/AndroidBackHandler.tsx')
  assert.match(backHandler, /const searchRef = useRef\(location\.search\)/)
  assert.match(backHandler, /const isSystemLogs =/)
  assert.match(backHandler, /new URLSearchParams\(searchRef\.current\)\.get\('section'\) === 'system-logs'/)
  assert.match(backHandler, /if \(isSystemLogs\) \{\s*if \(historyIndex > 0\) \{\s*navigate\(-1\)/)
  assert.match(backHandler, /navigate\('\/settings', \{ replace: true \}\)/)
  assert.doesNotMatch(backHandler, /const from = routeState &&/, 'redundant route-state branch must be removed')
})

test('Android AlertDialog theme sets explicit contrast for light and night themes', () => {
  const light = read('android/app/src/main/res/values/styles.xml')
  const night = read('android/app/src/main/res/values-night/styles.xml')

  for (const [name, xml] of [['light', light], ['night', night]]) {
    assert.match(xml, /<style name="AppAlertDialog" parent="Theme\.AppCompat\.(Light\.)?Dialog\.Alert">/, `${name} dialog style parent`)
    assert.match(xml, /name="android:textColorPrimary"/, `${name} title/message text color`)
    assert.match(xml, /name="android:textColorSecondary"/, `${name} secondary text color`)
    assert.match(xml, /name="android:colorBackground"/, `${name} dialog background`)
    assert.match(xml, /name="android:colorBackgroundFloating"/, `${name} floating dialog background`)
    assert.match(xml, /name="colorBackgroundFloating"/, `${name} AppCompat floating dialog background`)
    assert.doesNotMatch(xml, /name="android:textColorPrimaryInverse"/, `${name} must not override inverse text color`)
    assert.match(xml, /name="alertDialogTheme">@style\/AppAlertDialog</, `${name} AppCompat alert dialog theme`)
    assert.match(xml, /name="android:alertDialogTheme">@style\/AppAlertDialog</, `${name} framework alert dialog theme`)
  }
})
