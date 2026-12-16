/**
 * Non-blocking haptic pulse for the document peek sheet.
 *
 * Haptics are a flourish. A missing plugin, a rejected impact call, or a
 * rejected dynamic import must never block the preview sheet from opening.
 * The loaders are injectable so tests can simulate a failing native plugin.
 */

type CoreModule = {
  Capacitor?: { isNativePlatform?: () => boolean }
}

type HapticsModule = {
  Haptics?: { impact?: (options: { style?: unknown }) => Promise<void> | void }
  ImpactStyle?: { Light?: unknown }
}

export async function triggerPeekHaptic(loaders?: {
  loadCore?: () => Promise<CoreModule>
  loadHaptics?: () => Promise<HapticsModule>
}): Promise<void> {
  try {
    const core = await (loaders?.loadCore?.() ?? import('@capacitor/core'))
    if (!core?.Capacitor?.isNativePlatform?.()) return

    const haptics = (await (loaders?.loadHaptics?.() ?? import('@capacitor/haptics'))) as HapticsModule
    if (typeof haptics?.Haptics?.impact !== 'function') return

    await haptics.Haptics.impact({ style: haptics.ImpactStyle?.Light })
  } catch {
    // Haptics are a flourish, never a requirement for the peek.
  }
}
