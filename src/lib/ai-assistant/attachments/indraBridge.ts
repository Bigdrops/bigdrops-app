/**
 * Android-only bridge to the on-device Indra Tiny reader.
 *
 * This module is imported dynamically only after `isAndroidNative()` passes.
 * It never uploads an image: the File is copied to the Capacitor cache and the
 * native plugin reads that cached path locally.
 */

import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { isAndroidNative } from '@/lib/native/capacitor'

export interface IndraScanResult {
  htmlTables: string[]
  markdown: string
  rotation?: number
  skew?: number
}

export interface IndraScanOptions {
  signal?: AbortSignal
  onProgress?: (message: string) => void
  onJobId?: (jobId: string) => void
}

export interface IndraBridge {
  scan(file: File, options?: IndraScanOptions): Promise<IndraScanResult>
  cancel(jobId: string): Promise<void>
}

interface IndraOcrPluginLike {
  scanImage(options: { path: string; jobId: string }): Promise<IndraScanResult>
  cancel(options: { jobId: string }): Promise<void>
}

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp'])
const PDF_MESSAGE = 'PDF reading is not supported on device yet.'

function assertAndroid(): void {
  if (!isAndroidNative() || Capacitor.getPlatform() !== 'android') {
    throw new Error('On-device reading is available on Android only.')
  }
}

function makeJobId(): string {
  const random = globalThis.crypto?.randomUUID?.()
  return random ? `indra-${random}` : `indra-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

function extensionFor(file: File): string {
  const fromName = file.name.toLowerCase().split('.').pop()
  if (fromName === 'jpg' || fromName === 'jpeg') return 'jpg'
  if (fromName === 'png') return 'png'
  if (fromName === 'webp') return 'webp'
  if (file.type === 'image/png') return 'png'
  if (file.type === 'image/webp') return 'webp'
  return 'jpg'
}

async function readAsBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunk = 0x8000
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk))
  }
  return btoa(binary)
}

async function plugin(): Promise<IndraOcrPluginLike> {
  assertAndroid()
  return registerPlugin<IndraOcrPluginLike>('IndraOcr')
}

export const indraBridge: IndraBridge = {
  async scan(file, options = {}) {
    assertAndroid()
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
    if (isPdf) throw new Error(PDF_MESSAGE)
    if (!ALLOWED_MIME.has(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
      throw new Error('Choose a JPG, PNG or WebP image.')
    }

    const jobId = makeJobId()
    options.onJobId?.(jobId)
    const path = `indra-tiny/${jobId}.${extensionFor(file)}`
    const native = await plugin()
    let cached = false
    const onAbort = () => {
      void native.cancel({ jobId }).catch(() => undefined)
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      options.onProgress?.('Loading reader…')
      const base64 = await readAsBase64(file)
      await Filesystem.writeFile({
        path,
        data: base64,
        directory: Directory.Cache,
        recursive: true,
      })
      cached = true
      const uri = (await Filesystem.getUri({ path, directory: Directory.Cache })).uri
      options.onProgress?.('Reading on device…')
      const result = await native.scanImage({ path: uri, jobId })
      if (options.signal?.aborted) throw new Error('Reading cancelled.')
      return {
        htmlTables: Array.isArray(result.htmlTables) ? result.htmlTables : [],
        markdown: typeof result.markdown === 'string' ? result.markdown : '',
        rotation: typeof result.rotation === 'number' ? result.rotation : undefined,
        skew: typeof result.skew === 'number' ? result.skew : undefined,
      }
    } finally {
      options.signal?.removeEventListener('abort', onAbort)
      if (cached) {
        await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => undefined)
      }
    }
  },

  async cancel(jobId) {
    assertAndroid()
    const native = await plugin()
    await native.cancel({ jobId })
  },
}

export const PDF_UNSUPPORTED_MESSAGE = PDF_MESSAGE
