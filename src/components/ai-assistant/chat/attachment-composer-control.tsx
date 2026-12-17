import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Paperclip, XIcon } from 'lucide-react'

import { isAndroidNative } from '@/lib/native/capacitor'
import type { IndraScanResult } from '@/lib/ai-assistant/attachments/indraBridge'
import {
  parseIndraScan,
  type IndraTableRow,
} from '@/lib/ai-assistant/attachments/tableRows'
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

export function BoluAttachmentComposerControl({
  onComplete,
}: {
  onComplete: (rows: IndraTableRow[]) => void
}) {
  const android = isAndroidNative()
  const [fileName, setFileName] = useState<string | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const jobRef = useRef<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)

  function clear() {
    controllerRef.current?.abort()
    controllerRef.current = null
    if (preview) URL.revokeObjectURL(preview)
    setPreview(null)
    setFileName(null)
    setStatus(null)
    jobRef.current = null
  }

  useEffect(() => () => {
    controllerRef.current?.abort()
    if (preview) URL.revokeObjectURL(preview)
  }, [preview])

  if (!android) return null

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    clear()
    setError(null)
    setFileName(file.name)
    setPreview(URL.createObjectURL(file))
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      setStatus('Loading reader…')
      const { indraBridge } = await import('@/lib/ai-assistant/attachments/indraBridge')
      const result: IndraScanResult = await indraBridge.scan(file, {
        signal: controller.signal,
        onProgress: setStatus,
        onJobId: (id) => { jobRef.current = id },
      })
      setStatus(null)
      onComplete(parseIndraScan(result.htmlTables))
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : 'Could not read the image.')
      }
      setStatus(null)
    }
  }

  async function cancel() {
    const jobId = jobRef.current
    controllerRef.current?.abort()
    if (jobId) {
      try {
        const { indraBridge } = await import('@/lib/ai-assistant/attachments/indraBridge')
        await indraBridge.cancel(jobId)
      } catch {
        // Cancellation is best-effort; the bridge still clears state.
      }
    }
    clear()
  }

  return (
    <div className="ac-attachment-composer flex flex-col gap-2 px-3 pb-2">
      {!fileName ? (
        <label className="inline-flex cursor-pointer items-center gap-2 self-start text-xs font-medium text-[var(--ac-ink)]">
          <Paperclip className="size-4" aria-hidden="true" />
          Attach a photo
          <input
            type="file"
            className="sr-only"
            accept="image/jpeg,image/png,image/webp"
            onChange={(event) => void handleFile(event)}
            aria-label="Attach a JPG, PNG or WebP photo"
          />
        </label>
      ) : (
        <Attachment state={status ? 'uploading' : 'done'} size="sm" className="w-full">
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
