import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const deploy = require('../../../scripts/cloudzyro-deploy.cjs')

test('findUploadId reads the explicit Upload ID from get_upload_link prose', () => {
  const result = {
    content: [{
      type: 'text',
      text: 'Upload URL: https://api.cloudzyro.com/upload/token-abc\nUpload ID: up_123abc\nExpires in 15 minutes.',
    }],
  }
  assert.equal(deploy.findUploadId(result), 'up_123abc')
})

test('findUploadId reads structured JSON upload ids', () => {
  const result = {
    content: [{
      type: 'text',
      text: JSON.stringify({ upload_id: 'up_json_123' }),
    }],
  }
  assert.equal(deploy.findUploadId(result), 'up_json_123')
})

test('findUploadId does not fall back to the upload URL token', () => {
  const result = {
    content: [{ type: 'text', text: 'Upload URL: https://api.cloudzyro.com/upload/token-abc' }],
  }
  assert.equal(deploy.findUploadId(result), null)
})

test('findVersion and findStatus read prose deployment output', () => {
  const result = {
    content: [{ type: 'text', text: 'Version 20\nStatus: Building' }],
  }
  assert.equal(deploy.findVersion(result), '20')
  assert.equal(deploy.findStatus(result), 'Building')
  assert.equal(deploy.findStatus({ content: [{ type: 'text', text: 'Version 20 is Live now' }] }), 'Live now')
})
