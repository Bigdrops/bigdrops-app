#!/usr/bin/env node
/**
 * cloudzyro-deploy.cjs - one-command Cloudzyro backend deploy for BOUXRE.
 *
 * Steps (stops at the first failure):
 *   1. Record HEAD and the short git status.
 *   2. Typecheck.
 *   3. Bolu server tests.
 *   4. Build the server-only archive.
 *   5. Inspect the archive (forbidden paths, symlinks, embedded secrets).
 *   6. Read the Cloudzyro OAuth token and refuse it when expired.
 *   7. Upload the archive and trigger the deployment over the Cloudzyro MCP endpoint.
 *   8. Poll every 15s until the deployment is live.
 *   9. Verify https://bourxe-api.cloudzyro.app/health.
 *  10. Print the summary.
 *
 * `--dry-run` performs steps 1-6 and prints what step 7 would send. It never
 * calls the upload or deploy endpoints.
 *
 * Secrets are never printed: token values only ever appear masked.
 */

const { execSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const SITE = 'bourxe-api'
const SITE_ID = 'stf5d978b3bea505c3'
const MCP_URL = 'https://api.cloudzyro.com/mcp'
const HEALTH_URL = 'https://bourxe-api.cloudzyro.app/health'
const CONSOLE_URL = `https://console.cloudzyro.com/bigdrops/sites/${SITE_ID}`
const DEPLOY_MESSAGE = 'Bolu backend: approval tokens, task ownership, provider auto-discover'
const POLL_INTERVAL_MS = 15_000
const MAX_POLL_MS = 30 * 60 * 1000
const MCP_TIMEOUT_MS = 60_000

const DRY_RUN = process.argv.includes('--dry-run')
const ROOT = path.resolve(__dirname, '..')

const FORBIDDEN_ROOT_DIRS = new Set(['node_modules', '.git', 'supabase'])
const FORBIDDEN_BASENAMES = new Set(['bun.lock', '.vault-runtime.env'])
const FORBIDDEN_PACKAGES = new Set(['vite', 'react', 'react-dom', '@vitejs/plugin-react'])
const BINARY_EXTENSIONS = new Set([
  '.ttf', '.otf', '.woff', '.woff2', '.eot', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico',
  '.pdf', '.zip', '.gz', '.mp3', '.mp4', '.wasm', '.db', '.sqlite',
])
const SECRET_PATTERNS = [
  { name: 'sk- key', re: /sk-[A-Za-z0-9_-]{20,}/g },
  { name: 'Stripe live key', re: /sk_live_[A-Za-z0-9]{4,}/g },
  { name: 'Stripe test key', re: /sk_test_[A-Za-z0-9]{4,}/g },
  // JWT shape: three dot-separated segments starting with eyJ.
  { name: 'JWT', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
  { name: 'private key', re: /BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY/g },
]

// ---------------------------------------------------------------------------
// Output helpers
// ---------------------------------------------------------------------------

function step(n, title) {
  console.log(`\n[${n}/10] ${title}`)
}

function ok(message) {
  console.log(`  OK  ${message}`)
}

function info(message) {
  console.log(`      ${message}`)
}

function fail(message) {
  console.error(`  FAIL ${message}`)
}

function runCommand(label, command) {
  console.log(`  $ ${command}`)
  const result = spawnSync(command, { shell: true, stdio: 'inherit', cwd: ROOT })
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status ?? 'unknown'}`)
  }
}

/** Keeps a matched secret value from ever being printed in full. */
function mask(value) {
  const text = String(value)
  if (text.length <= 8) return '*'.repeat(Math.max(text.length, 4))
  return `${text.slice(0, 4)}...${text.slice(-4)}`
}

function formatTime(unixSeconds) {
  return new Date(unixSeconds * 1000).toISOString()
}

// ---------------------------------------------------------------------------
// Step 6 - Cloudzyro OAuth token
// ---------------------------------------------------------------------------

/**
 * Reads the Cloudzyro OAuth token from the MCP auth stores on this machine.
 * Returns every candidate with its expiry; token values stay internal.
 */
function readCloudzyroTokens(home = os.homedir()) {
  const candidates = []

  const opencodeFile = path.join(home, '.local', 'share', 'opencode', 'mcp-auth.json')
  if (fs.existsSync(opencodeFile)) {
    try {
      const data = JSON.parse(fs.readFileSync(opencodeFile, 'utf8'))
      const entry = data && data.cloudzyro
      if (entry && entry.tokens && entry.tokens.accessToken) {
        candidates.push({
          file: opencodeFile,
          token: String(entry.tokens.accessToken),
          // Epoch seconds (may be fractional).
          expiresAtSeconds: Number(entry.tokens.expiresAt),
        })
      }
    } catch (err) {
      candidates.push({ file: opencodeFile, token: null, error: err.message })
    }
  }

  const geminiFile = path.join(home, '.gemini', 'mcp-oauth-tokens.json')
  if (fs.existsSync(geminiFile)) {
    try {
      const list = JSON.parse(fs.readFileSync(geminiFile, 'utf8'))
      const entry = Array.isArray(list)
        ? list.find((item) => /cloudzyro/i.test(String(item.serverName || '')))
        : null
      if (entry && entry.token && entry.token.accessToken) {
        const raw = Number(entry.token.expiresAt)
        candidates.push({
          file: geminiFile,
          token: String(entry.token.accessToken),
          // This store uses epoch milliseconds.
          expiresAtSeconds: raw > 1e12 ? raw / 1000 : raw,
        })
      }
    } catch (err) {
      candidates.push({ file: geminiFile, token: null, error: err.message })
    }
  }

  const nowSeconds = Date.now() / 1000
  for (const candidate of candidates) {
    candidate.expired = !(candidate.expiresAtSeconds > nowSeconds)
  }
  return candidates
}

function pickValidToken(candidates) {
  return candidates.find((c) => c.token && !c.expired) || null
}

// ---------------------------------------------------------------------------
// Step 5 - archive inspection
// ---------------------------------------------------------------------------

function listArchive(entries) {
  return entries.map((entry) => entry.replace(/\\/g, '/').replace(/^\.\//, ''))
}

function inspectArchiveEntries(entries) {
  const problems = []
  for (const entry of listArchive(entries)) {
    const segments = entry.split('/')
    const base = segments[segments.length - 1]
    // Only the repository-root directories are forbidden; src/supabase is
    // ordinary application code and ships with the server.
    if (segments.length > 1 && FORBIDDEN_ROOT_DIRS.has(segments[0])) {
      problems.push(`forbidden path: ${entry}`)
    }
    if (base.startsWith('.env') || FORBIDDEN_BASENAMES.has(base)) {
      problems.push(`forbidden file: ${entry}`)
    }
  }
  return problems
}

function inspectArchivePackageJson(pkg) {
  const problems = []
  const all = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
  for (const name of Object.keys(all)) {
    if (FORBIDDEN_PACKAGES.has(name)) problems.push(`frontend package in package.json: ${name}`)
  }
  return problems
}

/** Scans one text file and returns masked secret matches (never the raw value). */
function scanTextForSecrets(fileName, text) {
  const findings = []
  for (const pattern of SECRET_PATTERNS) {
    pattern.re.lastIndex = 0
    let match
    while ((match = pattern.re.exec(text))) {
      findings.push({ file: fileName, pattern: pattern.name, masked: mask(match[0]) })
    }
  }
  return findings
}

/**
 * Inspects the built archive. Returns { problems, secretFindings, fileCount }.
 * The archive is extracted into a temporary directory that is always removed.
 */
function inspectArchive(zipPath) {
  if (!fs.existsSync(zipPath)) throw new Error(`Archive not found: ${zipPath}`)

  const entries = execSync(`tar -tf "${zipPath}"`, { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean)
  const detailed = execSync(`tar -tvf "${zipPath}"`, { encoding: 'utf8' })
    .split(/\r?\n/)
    .filter(Boolean)

  const problems = inspectArchiveEntries(entries)
  for (const line of detailed) {
    if (/^[lh]/.test(line)) problems.push(`link entry: ${line.split(/\s+/).slice(-3).join(' ')}`)
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudzyro-inspect-'))
  const secretFindings = []
  let fileCount = 0
  try {
    execSync(`tar -xf "${zipPath}" -C "${tempDir}"`, { stdio: 'pipe' })

    const pkgPath = path.join(tempDir, 'package.json')
    if (!fs.existsSync(pkgPath)) {
      problems.push('package.json is missing from the archive')
    } else {
      problems.push(...inspectArchivePackageJson(JSON.parse(fs.readFileSync(pkgPath, 'utf8'))))
    }

    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          walk(full)
          continue
        }
        if (!entry.isFile()) continue
        fileCount += 1
        // Binary assets (fonts, images) cannot carry a readable key literal.
        if (BINARY_EXTENSIONS.has(path.extname(full).toLowerCase())) continue
        const buffer = fs.readFileSync(full)
        if (buffer.subarray(0, 8000).includes(0)) continue
        const relative = path.relative(tempDir, full).replace(/\\/g, '/')
        secretFindings.push(...scanTextForSecrets(relative, buffer.toString('utf8')))
      }
    }
    walk(tempDir)
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }

  return { problems, secretFindings, fileCount }
}

// ---------------------------------------------------------------------------
// MCP client (steps 7-8)
// ---------------------------------------------------------------------------

let mcpRequestId = 0

function parseMcpMessages(text) {
  const messages = []
  const trimmed = String(text || '').trim()
  if (!trimmed) return messages
  try {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    // Streamable HTTP may answer with SSE frames.
  }
  for (const line of trimmed.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    const payload = line.slice(5).trim()
    if (!payload) continue
    try {
      messages.push(JSON.parse(payload))
    } catch {
      // Ignore non-JSON keepalive frames.
    }
  }
  return messages
}

async function mcpPost(token, sessionId, body) {
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  }
  if (sessionId) headers['Mcp-Session-Id'] = sessionId
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(MCP_TIMEOUT_MS),
  })
  const text = await response.text()
  return {
    status: response.status,
    sessionId: response.headers.get('mcp-session-id') || sessionId,
    messages: parseMcpMessages(text),
  }
}

async function mcpInitialize(token) {
  mcpRequestId += 1
  const init = await mcpPost(token, null, {
    jsonrpc: '2.0',
    id: mcpRequestId,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'bourxe-cloudzyro-deploy', version: '1.0.0' },
    },
  })
  const message = init.messages.find((m) => m.id === mcpRequestId)
  if (init.status !== 200 || !message || message.error) {
    throw new Error(`Cloudzyro MCP initialize failed (HTTP ${init.status}${message && message.error ? `, ${message.error.message || 'JSON-RPC error'}` : ''})`)
  }
  await mcpPost(token, init.sessionId, { jsonrpc: '2.0', method: 'notifications/initialized' })
  return init.sessionId
}

async function mcpCallTool(token, sessionId, name, args) {
  mcpRequestId += 1
  const id = mcpRequestId
  const response = await mcpPost(token, sessionId, {
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  })
  const message = response.messages.find((m) => m.id === id)
  if (!message) throw new Error(`Cloudzyro MCP ${name}: no response (HTTP ${response.status})`)
  if (message.error) {
    throw new Error(`Cloudzyro MCP ${name} failed: ${message.error.message || 'JSON-RPC error'}`)
  }
  const result = message.result || {}
  if (result.isError) {
    throw new Error(`Cloudzyro MCP ${name} failed: ${toolText(result).slice(0, 300)}`)
  }
  return { result, sessionId: response.sessionId }
}

function toolText(result) {
  if (!result) return ''
  if (Array.isArray(result.content)) {
    return result.content
      .map((item) => (item && item.type === 'text' ? String(item.text || '') : ''))
      .filter(Boolean)
      .join('\n')
  }
  return typeof result === 'string' ? result : JSON.stringify(result)
}

function toolJson(result) {
  const text = toolText(result)
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** Finds the first upload URL Cloudzyro returned, whatever the field name. */
function findUploadUrl(result) {
  const text = toolText(result) + '\n' + JSON.stringify(result || {})
  const match = text.match(/https:\/\/api\.cloudzyro\.com\/upload\/[A-Za-z0-9._~-]+/)
  return match ? match[0] : null
}

function findUploadId(result) {
  const parsed = toolJson(result) || {}
  const direct = parsed.upload_id || parsed.uploadId || (parsed.data && (parsed.data.upload_id || parsed.data.uploadId))
  if (direct) return String(direct).trim()
  const text = toolText(result)
  const match = text.match(/upload[_ ]?id\s*\*{0,2}\s*[:=]\s*\*{0,2}\s*["']?([A-Za-z0-9._~-]+)/i)
  if (match) return match[1]
  const prefixed = text.match(/\bup_[A-Za-z0-9._~-]+\b/)
  if (prefixed) return prefixed[0]
  return null
}

function findVersion(result) {
  const parsed = toolJson(result) || {}
  const candidates = [
    parsed.version,
    parsed.deploymentVersion,
    parsed.deployment_version,
    parsed.deploy_id,
    parsed.deployment_id,
    parsed.id,
    parsed.data && parsed.data.version,
    parsed.deployment && parsed.deployment.version,
  ]
  const found = candidates.find((value) => value !== undefined && value !== null)
  if (found !== undefined) return String(found)
  const text = toolText(result)
  const jsonMatch = text.match(/"version"\s*:\s*"?(\d+)/i)
  if (jsonMatch) return jsonMatch[1]
  const proseMatch = text.match(/\bversion\s*[:#]?\s*(\d+)\b/i)
  return proseMatch ? proseMatch[1] : null
}

function findStatus(result) {
  const parsed = toolJson(result) || {}
  const candidates = [
    parsed.status,
    parsed.state,
    parsed.deployment && parsed.deployment.status,
    parsed.data && parsed.data.status,
  ]
  const found = candidates.find((value) => typeof value === 'string' && value.length > 0)
  if (found) return found
  const text = toolText(result)
  const match = text.match(/(?:status|state)["']?\s*[:=]\s*["']?([A-Za-z][A-Za-z ]{1,40})/i)
  if (match) return match[1].trim()
  const known = text.match(/\b(Waiting to start|Live now|Building|Starting|Failed|Error|Cancelled|Stopped|Crash(?:ed)?)\b/i)
  return known ? known[1] : null
}

function findDeploymentId(result) {
  const parsed = toolJson(result) || {}
  const candidates = [
    parsed.deploy_id,
    parsed.deployment_id,
    parsed.deploymentId,
    parsed.id,
    parsed.data && (parsed.data.deploy_id || parsed.data.id),
  ]
  const found = candidates.find((value) => value !== undefined && value !== null)
  return found !== undefined ? String(found) : null
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  if (DRY_RUN) console.log('Cloudzyro deploy - DRY RUN (steps 1-6 only, no upload or deploy)')

  // 1. Record the git state (read only).
  step(1, 'Record git state')
  const head = execSync('git rev-parse HEAD', { encoding: 'utf8', cwd: ROOT }).trim()
  const status = execSync('git status --short', { encoding: 'utf8', cwd: ROOT })
  info(`HEAD ${head}`)
  info('git status --short:')
  for (const line of status.split(/\r?\n/).filter(Boolean)) info(`  ${line}`)

  // 2. Typecheck.
  step(2, 'Typecheck')
  runCommand('typecheck', 'bun run typecheck')
  ok('typecheck passed')

  // 3. Bolu server tests.
  step(3, 'Bolu server tests')
  runCommand('server tests', 'bun test src/tests/ai-assistant/server.test.ts')
  ok('server tests passed')

  // 4. Build the server-only archive.
  step(4, 'Build the Cloudzyro archive')
  runCommand('archive build', 'node scripts/build-cloudzyro-backend-zip.cjs')
  const zipPath = path.join(process.env.TEMP || os.tmpdir(), 'cloudzyro-server-only.zip')
  ok(`archive: ${zipPath}`)

  // 5. Inspect the archive.
  step(5, 'Inspect the archive')
  const inspection = inspectArchive(zipPath)
  info(`scanned ${inspection.fileCount} files`)
  for (const problem of inspection.problems) fail(problem)
  for (const finding of inspection.secretFindings) {
    fail(`possible secret (${finding.pattern}) in ${finding.file}: ${finding.masked}`)
  }
  if (inspection.problems.length || inspection.secretFindings.length) {
    throw new Error('archive inspection failed')
  }
  ok('no forbidden files, links or embedded secrets found')

  // 6. Token.
  step(6, 'Cloudzyro OAuth token')
  const candidates = readCloudzyroTokens()
  if (candidates.length === 0) throw new Error('no Cloudzyro token file found')
  for (const candidate of candidates) {
    const expiry = Number.isFinite(candidate.expiresAtSeconds)
      ? `${formatTime(candidate.expiresAtSeconds)} (${candidate.expired ? 'EXPIRED' : 'valid'})`
      : (candidate.error || 'unreadable')
    info(`${candidate.file}: ${expiry}`)
  }
  const tokenEntry = pickValidToken(candidates)
  if (!tokenEntry) throw new Error('the Cloudzyro OAuth token is missing or expired - reconnect the Cloudzyro MCP server')
  ok(`using ${tokenEntry.file}, valid until ${formatTime(tokenEntry.expiresAtSeconds)}`)

  // 7. Upload and deploy.
  step(7, 'Upload and deploy')
  if (DRY_RUN) {
    const size = fs.statSync(zipPath).size
    info('DRY RUN - nothing is sent. Step 7 would do:')
    info(`  POST ${MCP_URL}  tools/call get_upload_link  {"site":"${SITE}"}`)
    info(`  PUT  <upload URL returned by the tool>  Content-Type: application/zip  (${size} bytes)`)
    info(`  POST ${MCP_URL}  tools/call deploy_upload  {"site":"${SITE}","upload_id":"<from tool>","message":"${DEPLOY_MESSAGE}"}`)
    info(`  POST ${MCP_URL}  tools/call get_deployment  {"site":"${SITE}","version":"<from deploy>"}  every ${POLL_INTERVAL_MS / 1000}s`)
    info(`  GET  ${HEALTH_URL}`)
    console.log('\nDry run complete: steps 1-6 passed; nothing was uploaded or deployed.')
    return
  }

  const sessionId = await mcpInitialize(tokenEntry.token)
  const upload = await mcpCallTool(tokenEntry.token, sessionId, 'get_upload_link', { site: SITE })
  const uploadUrl = findUploadUrl(upload.result)
  const uploadId = findUploadId(upload.result)
  if (!uploadUrl || !uploadId) throw new Error('Cloudzyro did not return an upload URL and upload id (expected "Upload ID: up_...")')
  info(`upload id ${mask(uploadId)}`)

  const zip = fs.readFileSync(zipPath)
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/zip' },
    body: zip,
    signal: AbortSignal.timeout(5 * 60_000),
  })
  if (!put.ok) throw new Error(`archive upload failed with HTTP ${put.status}`)
  ok(`uploaded ${zip.length} bytes`)

  const deploy = await mcpCallTool(tokenEntry.token, sessionId, 'deploy_upload', {
    site: SITE,
    upload_id: uploadId,
    message: DEPLOY_MESSAGE,
  })
  let version = findVersion(deploy.result)
  let deploymentId = findDeploymentId(deploy.result)
  if (!version) {
    const latest = await mcpCallTool(tokenEntry.token, sessionId, 'get_deployment', { site: SITE })
    version = findVersion(latest.result)
    deploymentId = deploymentId || findDeploymentId(latest.result)
  }
  ok(`deploy requested${version ? ` for version ${version}` : ''}`)

  // 8. Poll.
  step(8, 'Poll deployment status')
  let live = false
  if (!version) {
    info('the deploy response did not include a version; check the console URL below')
  } else {
    const startedAt = Date.now()
    while (Date.now() - startedAt < MAX_POLL_MS) {
      const poll = await mcpCallTool(tokenEntry.token, sessionId, 'get_deployment', { site: SITE, version })
      const status = findStatus(poll.result) || 'unknown'
      info(`status: ${status}`)
      if (/live now|live|deployed|success/i.test(status)) {
        live = true
        break
      }
      if (/fail|error|cancel|crash|timeout|stopped/i.test(status)) {
        throw new Error(`deployment reported "${status}"`)
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS))
    }
    if (!live) throw new Error('deployment did not become live within 30 minutes')
  }

  // 9. Health.
  step(9, 'Health check')
  const healthResponse = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(30_000) })
  const healthBody = await healthResponse.json().catch(() => null)
  const healthOk = healthResponse.status === 200 && healthBody && healthBody.status === 'ok'
  info(`${HEALTH_URL} -> HTTP ${healthResponse.status} status=${healthBody ? healthBody.status : 'unparsed'}`)
  if (!healthOk) throw new Error('health check failed')

  // 10. Summary.
  step(10, 'Summary')
  console.log(`  version:       ${version || 'unknown'}`)
  console.log(`  deployment id: ${deploymentId || 'unknown'}`)
  console.log(`  console:       ${deploymentId ? `${CONSOLE_URL}/deploys/${deploymentId}` : CONSOLE_URL}`)
  console.log(`  health:        ${healthResponse.status} ${healthBody ? JSON.stringify(healthBody).slice(0, 200) : ''}`)
  console.log('\nDeployment complete.')
}

if (require.main === module) {
  main().catch((err) => {
    fail(err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
}

module.exports = {
  DEPLOY_MESSAGE,
  HEALTH_URL,
  MCP_URL,
  SITE,
  findStatus,
  findUploadId,
  findUploadUrl,
  findVersion,
  inspectArchive,
  inspectArchiveEntries,
  inspectArchivePackageJson,
  mask,
  parseMcpMessages,
  readCloudzyroTokens,
  scanTextForSecrets,
}
