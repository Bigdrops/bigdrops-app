/**
 * documentLongPress.ts — guarded bridge to the native Android long-press plugin.
 *
 * The plugin (`LongPressPlugin.java`) is registered in `MainActivity`. It owns
 * the gesture timing in the Android view layer and sends the
 * `data-document-id` of the row under the finger. This wrapper follows the
 * existing native convention (`foldAwareness`, `boluSpeech`): probe for the
 * plugin, call it, and degrade to a safe value when the call fails.
 */

import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export type DocumentLongPressEvent = {
  documentId: string
  /** CSS pixels inside the WebView viewport. */
  x: number
  y: number
}

type LongPressPlugin = {
  start(): Promise<{ attached: boolean }>
  stop(): Promise<void>
  addListener(
    eventName: 'longPress',
    listenerFunc: (event: DocumentLongPressEvent) => void,
  ): Promise<PluginListenerHandle>
}

const LongPress = registerPlugin<LongPressPlugin>('LongPress')

export function hasDocumentLongPress(): boolean {
  try {
    return Capacitor.isPluginAvailable('LongPress')
  } catch {
    return false
  }
}

/** Attaches the native touch listener. Returns false when the bridge refused. */
export async function startDocumentLongPress(): Promise<boolean> {
  if (!hasDocumentLongPress()) return false

  try {
    const result = await LongPress.start()
    return result?.attached === true
  } catch {
    return false
  }
}

export async function stopDocumentLongPress(): Promise<void> {
  if (!hasDocumentLongPress()) return

  try {
    await LongPress.stop()
  } catch {
    // A rejected stop must not break the list.
  }
}

export async function onDocumentLongPress(
  listener: (event: DocumentLongPressEvent) => void,
): Promise<PluginListenerHandle | null> {
  if (!hasDocumentLongPress()) return null

  try {
    return await LongPress.addListener('longPress', listener)
  } catch {
    return null
  }
}
