import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Route, Routes, useLocation } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import ErrorBoundary from '@/components/ErrorBoundary'
import PageLoader from '@/components/app/PageLoader'
import { isAndroidNative } from '@/lib/native/capacitor'
import { normalizeHexColor, hexToHslTriplet } from '@/lib/colorTheme'

import { getThemePreset, getDarkVariantBundle, getDarkVariantSemanticTokens, isThemePresetId } from '@/lib/themePresets'
import type { ThemePresetId } from '@/lib/themePresets'
import {
  applyThemeTokenBundle,
  clearThemeTokenBundle,
  normalizeThemeTokenBundle,
  type ThemeTokenBundle,
  type ThemeToken,
} from '@/lib/themeTokens'
import { useUserThemePreferences, type UserThemePreference } from '@/hooks/useUserThemePreferences'
import { ThemePreferenceProvider } from '@/contexts/ThemePreferenceContext'
import {
  AuthorizationProvider,
} from '@/lib/tenant/contexts'
import { BoluAssistantProvider } from '@/components/ai-assistant/BoluAssistantProvider'

const AndroidSystemBars = lazy(() => import('@/components/app/AndroidSystemBars'))
const AndroidFoldAwareness = lazy(() => import('@/components/app/AndroidFoldAwareness'))
const KeyboardAwareness = lazy(() => import('@/components/app/KeyboardAwareness'))
const Dashboard = lazy(() => import('@/pages/Dashboard'))
const Invoices = lazy(() => import('@/pages/Invoices'))
const Quotations = lazy(() => import('@/pages/Quotations'))
const NewQuotation = lazy(() => import('@/pages/NewQuotation'))
const ViewQuotation = lazy(() => import('@/pages/ViewQuotation'))
const EditQuotation = lazy(() => import('@/pages/EditQuotation'))
const CSR = lazy(() => import('@/pages/CSR'))
const Clients = lazy(() => import('@/pages/Clients'))
const AddClient = lazy(() => import('@/pages/AddClient'))
const EditClient = lazy(() => import('@/pages/EditClient'))
const ClientDetail = lazy(() => import('@/pages/ClientDetail'))
const Suppliers = lazy(() => import('@/pages/Suppliers'))
const AddSupplier = lazy(() => import('@/pages/AddSupplier'))
const EditSupplier = lazy(() => import('@/pages/EditSupplier'))
const SupplierDetail = lazy(() => import('@/pages/SupplierDetail'))
const PurchaseOrders = lazy(() => import('@/pages/PurchaseOrders'))
const NewPurchaseOrder = lazy(() => import('@/pages/NewPurchaseOrder'))
const EditPurchaseOrder = lazy(() => import('@/pages/EditPurchaseOrder'))
const PurchaseOrderDetail = lazy(() => import('@/pages/PurchaseOrderDetail'))
const NewInvoice = lazy(() => import('@/pages/NewInvoice'))
const ViewInvoice = lazy(() => import('@/pages/ViewInvoice'))
const EditInvoice = lazy(() => import('@/pages/EditInvoice'))
const NewCSR = lazy(() => import('@/pages/NewCSR'))
const ViewCSR = lazy(() => import('@/pages/ViewCSR'))
const EditCSR = lazy(() => import('@/pages/EditCSR'))
const Settings = lazy(() => import('@/pages/Settings'))
const WhatsNew = lazy(() => import('@/pages/WhatsNew'))
const Projects = lazy(() => import('@/pages/Projects'))
const NewProject = lazy(() => import('@/pages/NewProject'))
const ProjectDetail = lazy(() => import('@/pages/ProjectDetail'))
const ProjectDocumentView = lazy(() => import('@/pages/ProjectDocumentView'))
const Reports = lazy(() => import('@/pages/Reports'))
const ComplianceHub = lazy(() => import('@/pages/ComplianceHub'))
const ItemLibraryPage = lazy(() => import('@/modules/item-library/pages/ItemLibraryPage'))
const Waybills = lazy(() => import('@/pages/Waybills'))
const NewWaybill = lazy(() => import('@/pages/NewWaybill'))
const EditWaybill = lazy(() => import('@/pages/EditWaybill'))
const ViewWaybill = lazy(() => import('@/pages/ViewWaybill'))
const Rfqs = lazy(() => import('@/pages/Rfqs'))
const NewRfq = lazy(() => import('@/pages/NewRfq'))
const EditRfq = lazy(() => import('@/pages/EditRfq'))
const ViewRfq = lazy(() => import('@/pages/ViewRfq'))
const CostPricingSheets = lazy(() => import('@/pages/CostPricingSheets'))
const NewCps = lazy(() => import('@/pages/NewCps'))
const EditCps = lazy(() => import('@/pages/EditCps'))
const ViewCps = lazy(() => import('@/pages/ViewCps'))
const Receipts = lazy(() => import('@/pages/Receipts'))
const ViewReceipt = lazy(() => import('@/pages/ViewReceipt'))
const Letters = lazy(() => import('@/pages/Letters'))
const NewLetter = lazy(() => import('@/pages/NewLetter'))
const EditLetter = lazy(() => import('@/pages/EditLetter'))
const ViewLetter = lazy(() => import('@/pages/ViewLetter'))
const NotificationSettingsPage = lazy(() => import('@/pages/settings/NotificationSettingsPage'))
const MoreOptions = lazy(() => import('@/pages/MoreOptions'))
const DesignLab = lazy(() => import('@/pages/DesignLab'))
const PhotoHeroPreview = lazy(() => import('@/pages/PhotoHeroPreview'))
const DashboardThemeExperiment = lazy(() => import('@/pages/DashboardThemeExperiment'))
const InvoiceThemeExperiment = lazy(() => import('@/pages/InvoiceThemeExperiment'))
const CsrThemeExperiment = lazy(() => import('@/pages/CsrThemeExperiment'))
const OnboardingV4Preview = lazy(() => import('@/pages/OnboardingV4Preview'))
const OnboardingV5Preview = lazy(() => import('@/pages/OnboardingV5Preview'))
const ColdLaunchThemeExperiment = lazy(() => import('@/pages/ColdLaunchThemeExperiment'))
const AndroidUpdateExperiment = lazy(() => import('@/pages/AndroidUpdateExperiment'))
const BoluInfraExperiment = lazy(() => import('@/pages/BoluInfraExperiment'))
const SidebarLabExperiment = lazy(() => import('@/pages/SidebarLabExperiment'))
const DocumentPeekLab = lazy(() => import('@/pages/DocumentPeekLab'))
const AccountingOverview = lazy(() => import('@/pages/accounting/AccountingOverview'))
const Accounts = lazy(() => import('@/pages/accounting/Accounts'))
const Periods = lazy(() => import('@/pages/accounting/Periods'))
const Journal = lazy(() => import('@/pages/accounting/Journal'))
const NewJournalEntry = lazy(() => import('@/pages/accounting/NewJournalEntry'))
const TaxOverview = lazy(() => import('@/pages/tax/TaxOverview'))
const NewTaxComputation = lazy(() => import('@/pages/tax/NewTaxComputation'))
const TaxDetail = lazy(() => import('@/pages/tax/TaxDetail'))
const SetPasswordModal = lazy(() => import('@/components/app/SetPasswordModal'))
const TenantDebug = lazy(() => import('@/pages/debug/TenantDebug'))
const ErrorsDashboard = lazy(() => import('@/pages/debug/ErrorsDashboard'))

type Profile = {
  id: string
  has_password?: boolean | null
  is_approved?: boolean | null
  email?: string | null
}

type AppShellProps = {
  session: Session
  profile: Profile | null
  onProfileUpdate: () => void | Promise<void>
}

const withBoundary = (element: ReactNode) => <ErrorBoundary>{element}</ErrorBoundary>

function InitialRouteReadyMarker({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    onReady()
  }, [onReady])

  return null
}

// Theme application uses user-scoped preferences (user_preferences table),
// NOT tenant-scoped settings. This ensures each user's theme choice is independent.
//
// Theme model: each theme family (slate-navy, amber-terracotta, etc.) has light and dark variants.
// Liquid Onyx is NOT a separate theme — it is Slate Navy's dark variant.
function AppThemeManager({ userId, preference }: { userId: string; preference: UserThemePreference }) {
  const lastApplied = useRef<{ themePresetId: string | null; isDark: boolean | null }>({
    themePresetId: null,
    isDark: null,
  })

  // A layout effect, not a passive one: the theme must be on the DOM before
  // the browser paints, and before it captures the "new theme" snapshot of the
  // view transition that `runThemeTransition` starts.
  useLayoutEffect(() => {
    const root = document.documentElement
    let appliedTokens: ThemeToken[] = []
    let appliedSemanticProps: string[] = []

    // Stable reference to preference — read inside effect to avoid stale closures.
    // The effect dependency array (themePresetId, themeMode) controls when this runs.
    const currentPreference = preference

    const getSystemDark = () => window.matchMedia('(prefers-color-scheme: dark)').matches

    const determineIsDark = (): boolean => {
      const mode = currentPreference.themeMode
      if (mode === 'dark') return true
      if (mode === 'light') return false
      return getSystemDark()
    }

    // Resolve the theme family ID from the user's personal preference.
    // Defined inside the effect to always read the current preference, avoiding stale closures.
    const getEffectiveThemeId = (): string => {
      const presetId = currentPreference.themePresetId

      if (presetId && isThemePresetId(presetId)) {
        return presetId
      }

      // Legacy preset migration
      if (presetId === 'bmw') return 'slate-navy'
      if (presetId === 'modern-minimalist') return 'slate-navy'

      // Default: slate-navy
      return 'slate-navy'
    }

    const applyTheme = () => {
      const themeId = getEffectiveThemeId()
      const isDark = determineIsDark()

      // Avoid redundant application — same theme + same mode = skip
      if (
        lastApplied.current.themePresetId === themeId &&
        lastApplied.current.isDark === isDark
      ) {
        return
      }

      // Cleanup previously applied variables to prevent leak
      clearThemeTokenBundle(appliedTokens)
      for (const prop of appliedSemanticProps) {
        root.style.removeProperty(prop)
      }

      // Apply dark class — single owner of DOM class mutations
      root.classList.toggle('dark', isDark)

      const preset = getThemePreset(themeId)
      const effectiveDark = isDark && preset && !preset.isDark

      let bundle: ThemeTokenBundle
      let semanticTokens: Record<string, string>

      if (effectiveDark) {
        bundle = getDarkVariantBundle(themeId as any) ?? preset?.bundle ?? {}
        semanticTokens = getDarkVariantSemanticTokens(themeId as any) ?? preset?.semanticTokens ?? {}
      } else {
        bundle = preset?.bundle ?? {}
        semanticTokens = preset?.semanticTokens ?? {}
      }

      // Resolve Density & Padding
      const density = bundle['bd-layout-density'] || 'standard'
      if (!bundle['bd-layout-padding']) {
        const paddingMap: Record<string, string> = {
          compact: '0.5rem',
          standard: '1.5rem',
          comfortable: '2rem',
        }
        bundle['bd-layout-padding'] = paddingMap[density] || '1.5rem'
      }

      // Apply bd-* and shadcn token bundle
      appliedTokens = applyThemeTokenBundle(bundle)

      // Apply PRD semantic tokens (--bg, --surface, --ink, etc.)
      appliedSemanticProps = []
      for (const [key, value] of Object.entries(semanticTokens)) {
        root.style.setProperty(key, value)
        appliedSemanticProps.push(key)
      }

      // Apply visibility classes
      const showSidebar = bundle['bd-layout-sidebar'] !== 'hidden'
      const showBottomNav = bundle['bd-layout-nav'] !== 'hidden'
      root.classList.toggle('bd-sidebar-hidden', !showSidebar)
      root.classList.toggle('bd-nav-hidden', !showBottomNav)

      // Record last applied state
      lastApplied.current = { themePresetId: themeId, isDark }
    }

    // Initial apply
    applyTheme()

    // Listen to system preference changes if in 'system' mode
    if (currentPreference.themeMode === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
      const handleSystemThemeChange = () => {
        applyTheme()
      }
      mediaQuery.addEventListener('change', handleSystemThemeChange)
      return () => {
        mediaQuery.removeEventListener('change', handleSystemThemeChange)
        // Cleanup applied theme variables
        clearThemeTokenBundle(appliedTokens)
        for (const prop of appliedSemanticProps) {
          root.style.removeProperty(prop)
        }
        root.classList.remove('bd-sidebar-hidden', 'bd-nav-hidden')
        lastApplied.current = { themePresetId: null, isDark: null }
      }
    }

    return () => {
      clearThemeTokenBundle(appliedTokens)
      for (const prop of appliedSemanticProps) {
        root.style.removeProperty(prop)
      }
      root.classList.remove('bd-sidebar-hidden', 'bd-nav-hidden')
      lastApplied.current = { themePresetId: null, isDark: null }
    }
  }, [preference.themePresetId, preference.themeMode])

  return null
}

export default function AppShell({ session, profile, onProfileUpdate }: AppShellProps) {
  const location = useLocation()
  const provider = session?.user?.app_metadata?.provider
  const showSetPassword = Boolean(profile && !profile.has_password && provider !== 'email')
  const showAndroidBackHandler = isAndroidNative()
  const [initialRouteReady, setInitialRouteReady] = useState(false)
  const markInitialRouteReady = useCallback(() => {
    setInitialRouteReady(true)
  }, [])

  // SINGLE source of truth for theme preference state.
  // Both AppThemeManager and DashboardOverview consume this shared state.
  const { preference, loading: prefLoading, save: saveThemePref } = useUserThemePreferences(session.user.id)

  return (
    <>
      <Suspense fallback={null}>
        <KeyboardAwareness />
      </Suspense>
      {showAndroidBackHandler && (
        <Suspense fallback={null}>
          <>
            <AndroidSystemBars />
            <AndroidFoldAwareness />
          </>
        </Suspense>
      )}
      {showSetPassword && (
        <Suspense fallback={null}>
          <SetPasswordModal onComplete={onProfileUpdate} />
        </Suspense>
      )}
      <Suspense
        fallback={
          <PageLoader
            variant={initialRouteReady ? 'default' : 'startup'}
            tipPathname={location.pathname || '/'}
          />
        }
      >
        <ThemePreferenceProvider value={{ preference, loading: prefLoading, save: saveThemePref, refresh: () => Promise.resolve() }}>
          <AppThemeManager userId={session.user.id} preference={preference} />
        <AuthorizationProvider userId={session.user.id}>
          <BoluAssistantProvider>
          <Routes>
            <Route path="/" element={withBoundary(<Dashboard session={session} preference={preference} saveThemePref={saveThemePref} />)} />
          <Route path="/invoices" element={withBoundary(<Invoices />)} />
          <Route path="/invoices/new" element={withBoundary(<NewInvoice />)} />
          <Route path="/invoices/edit/:id" element={withBoundary(<EditInvoice />)} />
          <Route path="/invoices/:id" element={withBoundary(<ViewInvoice />)} />
          <Route path="/quotations" element={withBoundary(<Quotations />)} />
          <Route path="/quotations/new" element={withBoundary(<NewQuotation />)} />
          <Route path="/quotations/edit/:id" element={withBoundary(<EditQuotation />)} />
          <Route path="/quotations/:id" element={withBoundary(<ViewQuotation />)} />
          <Route path="/csr" element={withBoundary(<CSR />)} />
          <Route path="/csr/new" element={withBoundary(<NewCSR />)} />
          <Route path="/csr/edit/:id" element={withBoundary(<EditCSR />)} />
          <Route path="/csr/:id" element={withBoundary(<ViewCSR />)} />
          <Route path="/clients" element={withBoundary(<Clients />)} />
          <Route path="/clients/new" element={withBoundary(<AddClient />)} />
          <Route path="/clients/edit/:id" element={withBoundary(<EditClient />)} />
          <Route path="/clients/:id" element={withBoundary(<ClientDetail />)} />
          <Route path="/suppliers" element={withBoundary(<Suppliers />)} />
          <Route path="/suppliers/new" element={withBoundary(<AddSupplier />)} />
          <Route path="/suppliers/edit/:id" element={withBoundary(<EditSupplier />)} />
          <Route path="/suppliers/:id" element={withBoundary(<SupplierDetail />)} />
          <Route path="/purchase-orders" element={withBoundary(<PurchaseOrders />)} />
          <Route path="/purchase-orders/new" element={withBoundary(<NewPurchaseOrder />)} />
          <Route path="/purchase-orders/edit/:id" element={withBoundary(<EditPurchaseOrder />)} />
          <Route path="/purchase-orders/:id" element={withBoundary(<PurchaseOrderDetail />)} />
          <Route path="/settings" element={withBoundary(<Settings />)} />
          <Route path="/whats-new" element={withBoundary(<WhatsNew />)} />
          <Route path="/settings/notifications" element={withBoundary(<NotificationSettingsPage />)} />
          <Route path="/more" element={withBoundary(<MoreOptions />)} />
          <Route path="/design-lab" element={withBoundary(<DesignLab />)} />
          <Route path="/photohero-preview" element={withBoundary(<PhotoHeroPreview />)} />
          <Route path="/design-lab/dashboard-theme" element={withBoundary(<DashboardThemeExperiment />)} />
          <Route path="/design-lab/invoice-theme" element={withBoundary(<InvoiceThemeExperiment />)} />
          <Route path="/design-lab/csr-theme" element={withBoundary(<CsrThemeExperiment />)} />
          <Route path="/design-lab/onboarding-v4" element={withBoundary(<OnboardingV4Preview />)} />
          <Route path="/design-lab/onboarding-v5" element={withBoundary(<OnboardingV5Preview />)} />
          <Route path="/design-lab/cold-launch" element={withBoundary(<ColdLaunchThemeExperiment />)} />
          <Route path="/design-lab/android-update" element={withBoundary(<AndroidUpdateExperiment />)} />
          <Route path="/design-lab/bolu-infra" element={withBoundary(<BoluInfraExperiment />)} />
          <Route path="/design-lab/sidebar-lab" element={withBoundary(<SidebarLabExperiment />)} />
          <Route path="/design-lab/document-peek" element={withBoundary(<DocumentPeekLab />)} />
          <Route path="/accounting" element={withBoundary(<AccountingOverview />)} />
          <Route path="/accounting/accounts" element={withBoundary(<Accounts />)} />
          <Route path="/accounting/periods" element={withBoundary(<Periods />)} />
          <Route path="/accounting/journal" element={withBoundary(<Journal />)} />
          <Route path="/accounting/journal/new" element={withBoundary(<NewJournalEntry />)} />
          <Route path="/tax" element={withBoundary(<TaxOverview />)} />
          <Route path="/tax/new" element={withBoundary(<NewTaxComputation />)} />
          <Route path="/tax/:id" element={withBoundary(<TaxDetail />)} />
          <Route path="/projects" element={withBoundary(<Projects />)} />
          <Route path="/projects/new" element={withBoundary(<NewProject />)} />
          <Route
            path="/projects/:projectId/documents/:documentId"
            element={withBoundary(<ProjectDocumentView />)}
          />
          <Route path="/projects/:id" element={withBoundary(<ProjectDetail />)} />
          <Route path="/reports" element={withBoundary(<Reports />)} />
          <Route path="/compliance" element={withBoundary(<ComplianceHub />)} />
          <Route path="/item-library" element={withBoundary(<ItemLibraryPage />)} />
          <Route path="/waybills" element={withBoundary(<Waybills />)} />
          <Route path="/waybills/new" element={withBoundary(<NewWaybill />)} />
          <Route path="/waybills/:id/edit" element={withBoundary(<EditWaybill />)} />
          <Route path="/waybills/:id" element={withBoundary(<ViewWaybill />)} />
          <Route path="/rfqs" element={withBoundary(<Rfqs />)} />
          <Route path="/rfqs/new" element={withBoundary(<NewRfq />)} />
          <Route path="/rfqs/edit/:id" element={withBoundary(<EditRfq />)} />
          <Route path="/rfqs/:id" element={withBoundary(<ViewRfq />)} />
          <Route path="/cost-pricing-sheets" element={withBoundary(<CostPricingSheets />)} />
          <Route path="/cost-pricing-sheets/new" element={withBoundary(<NewCps />)} />
          <Route path="/cost-pricing-sheets/edit/:id" element={withBoundary(<EditCps />)} />
          <Route path="/cost-pricing-sheets/:id" element={withBoundary(<ViewCps />)} />
          <Route path="/receipts" element={withBoundary(<Receipts />)} />
          <Route path="/receipts/:id" element={withBoundary(<ViewReceipt />)} />
          <Route path="/letters" element={withBoundary(<Letters />)} />
          <Route path="/letters/new" element={withBoundary(<NewLetter />)} />
          <Route path="/letters/edit/:id" element={withBoundary(<EditLetter />)} />
          <Route path="/letters/:id" element={withBoundary(<ViewLetter />)} />
          <Route path="/debug/tenant" element={withBoundary(<TenantDebug session={session} />)} />
          {window.location.hostname === 'localhost' && (
            <Route path="/debug/errors" element={withBoundary(<ErrorsDashboard />)} />
          )}
            </Routes>
            <InitialRouteReadyMarker onReady={markInitialRouteReady} />
          </BoluAssistantProvider>
          </AuthorizationProvider>
        </ThemePreferenceProvider>
      </Suspense>
    </>
  )
}
