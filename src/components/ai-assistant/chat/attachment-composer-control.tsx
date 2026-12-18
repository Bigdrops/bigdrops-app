import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Paperclip, XIcon } from 'lucide-react'

import { isAndroidNative } from '@/lib/native/capacitor'
import {
  readDocumentWithRouting,
  type ReaderMode,
  type ReaderProvenance,
} from '@/lib/ai-assistant/attachments/readerRouter'
import { parseIndraScan, type IndraTableRow } from '@/lib/ai-assistant/attachments/tableRows'
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from '@/components/ui/attachment'
import { Spinner } from '@/components/ui/spinner'

type ReaderSource = 'indra' | 'cloud'

const INDRA_ACCEPT = 'image/jpeg,image/png,image/webp'
const CLOUD_ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp'

export const READER_STATUS: Record<'indra' | 'cloud' | 'cloudFallback', string> = {
  indra: 'Reading on device…',
  cloud: 'Uploading & reading…',
  cloudFallback: 'Cloud unavailable — reading on device…',
}

const READER_MODE_HINTS: Record<ReaderMode, string> = {
  'on-device': 'Images only · offline · no upload. Choose Cloud or Auto for PDFs.',
  cloud: 'PDF, JPG, PNG or WebP · uploads the document. Images fall back to device only if Cloud is unavailable.',
  auto: 'Uses Cloud when online; switches back to device if unavailable',
}

export function BoluAttachmentComposerControl({
  onComplete,
  tenantId,
}: {
  onComplete: (rows: IndraTableRow[], provenance?: ReaderProvenance) => void
  tenantId?: string | null
}) {
  const android = isAndroidNative()
  const [readerMode, setReaderMode] = useState<ReaderMode>('on-device')
  const [fileName, setFileName] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const jobRef = useRef<string | null>(null)
  const sourceRef = useRef<ReaderSource | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const previewRef = useRef<string | null>(null)

  function clear() {
    controllerRef.current?.abort()
    controllerRef.current = null
    jobRef.current = null
    sourceRef.current = null
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current)
      previewRef.current = null
    }
    setPreview(null)
    setFileName(null)
    setStatus(null)
  }

  useEffect(() => () => {
    controllerRef.current?.abort()
    if (previewRef.current) URL.revokeObjectURL(previewRef.current)
  }, [])

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    clear()
    setError(null)
    setFileName(file.name)
    const objectUrl = URL.createObjectURL(file)
    previewRef.current = objectUrl
    setPreview(objectUrl)
    const controller = new AbortController()
    controllerRef.current = controller
    const mode: ReaderMode = android ? readerMode : 'cloud'
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false

    try {
      setStatus(mode === 'on-device' ? READER_STATUS.indra : READER_STATUS.cloud)
      const result = await readDocumentWithRouting({
        file,
        mode,
        isAndroid: android,
        isOnline,
        signal: controller.signal,
        runIndra: async (inputFile, signal) => {
          sourceRef.current = 'indra'
          const { indraBridge } = await import('@/lib/ai-assistant/attachments/indraBridge')
          return indraBridge.scan(inputFile, {
            signal,
            onProgress: (message) => {
              if (!controller.signal.aborted) setStatus(message)
            },
            onJobId: (id) => { jobRef.current = id },
          })
        },
        runCloud: async (inputFile, signal) => {
          sourceRef.current = 'cloud'
          const { cloudParseBridge } = await import('@/lib/ai-assistant/attachments/cloudParseBridge')
          return cloudParseBridge.parse(inputFile, { signal, tenantId })
        },
        onFallback: () => {
          sourceRef.current = 'indra'
          if (!controller.signal.aborted) setStatus(READER_STATUS.cloudFallback)
        },
      })
      if (controller.signal.aborted) return
      jobRef.current = null
      setStatus(null)
      const rows = parseIndraScan(
        result.htmlTables,
        result.reader === 'llamaparse' ? result.markdown : '',
      )
      const provenance: ReaderProvenance = result.fallbackReason
        ? { reader: result.reader, fallbackReason: result.fallbackReason }
        : { reader: result.reader }
      onComplete(rows, provenance)
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : 'Could not read the document.')
        setStatus(null)
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }

  async function cancel() {
    const jobId = jobRef.current
    const activeSource = sourceRef.current
    controllerRef.current?.abort()
    if (jobId && activeSource === 'indra') {
      try {
        const { indraBridge } = await import('@/lib/ai-assistant/attachments/indraBridge')
        await indraBridge.cancel(jobId)
      } catch {
        // Cancellation is best-effort; the bridge still clears state.
      }
    }
    clear()
  }

  const activeMode: ReaderMode = android ? readerMode : 'cloud'
  const accept = activeMode === 'on-device' ? INDRA_ACCEPT : CLOUD_ACCEPT
  const fileLabel =
    activeMode === 'on-device'
      ? 'Read a JPG, PNG or WebP image on device with Indra'
      : 'Attach a PDF, JPG, PNG or WebP with Cloud Reader (LlamaParse)'
  const fileInput = (
    <input
      type="file"
      className="sr-only"
      accept={accept}
      onChange={(event) => void handleFile(event)}
      aria-label={fileLabel}
    />
  )

  return (
    <div className="ac-attachment-composer flex flex-col gap-2 px-3 pb-2">
      {!fileName ? (
        android ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="sr-only">Choose how to read the document</legend>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {(['on-device', 'cloud', 'auto'] as const).map((mode) => (
                  <label
                    key={mode}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-[var(--ac-ink)]"
                  >
                    <input
                      type="radio"
                      name="bolu-reader-mode"
                      value={mode}
                      checked={readerMode === mode}
                      onChange={() => setReaderMode(mode)}
                      className="accent-[var(--ac-accent)]"
                    />
                    {mode === 'on-device' ? 'On-device' : mode === 'cloud' ? 'Cloud' : 'Auto'}
                  </label>
                ))}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 self-start text-xs font-medium text-[var(--ac-ink)]">
                <Paperclip className="size-4" aria-hidden="true" />
                Attach document
                {fileInput}
              </label>
            </div>
            <p className="text-[11px] text-[var(--ac-muted)]">{READER_MODE_HINTS[readerMode]}</p>
          </fieldset>
        ) : (
          <div className="flex flex-col gap-1">
            <label className="inline-flex cursor-pointer items-center gap-2 self-start text-xs font-medium text-[var(--ac-ink)]">
              <Paperclip className="size-4" aria-hidden="true" />
              Cloud Reader (LlamaParse)
              {fileInput}
            </label>
            <p className="text-[11px] text-[var(--ac-muted)]">
              PDF, JPG, PNG or WebP · uploads the document for reading.
            </p>
          </div>
        )
      ) : (
        <Attachment state={status ? 'uploading' : error ? 'error' : 'done'} size="sm" className="w-full">
          <AttachmentMedia variant={status ? 'icon' : 'image'}>
            {status ? (
              <Spinner />
            ) : preview ? (
              <img src={preview} alt="" />
            ) : null}
          </AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle>{fileName}</AttachmentTitle>
            <AttachmentDescription>
              {error ?? status ?? 'Ready to review'}
            </AttachmentDescription>
          </AttachmentContent>
          <AttachmentActions>
            <AttachmentAction
              type="button"
              aria-label={status ? 'Cancel reading' : 'Remove attachment'}
              onClick={() => void cancel()}
            >
              <XIcon className="size-4" aria-hidden="true" />
            </AttachmentAction>
          </AttachmentActions>
        </Attachment>
      )}
      {error ? <p className="text-xs text-destructive" role="alert">{error}</p> : null}
    </div>
  )
}
