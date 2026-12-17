import * as React from 'react'
import { BrowserRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useState, useRef, useCallback, lazy, Suspense } from 'react'
import type { Session, AuthChangeEvent, Subscription } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { Toaster } from '@/components/ui/toaster'
import { NativeFeedbackRenderer } from '@/lib/native-feedback-renderer'
import ErrorBoundary from '@/components/ErrorBoundary'
import AppShell from '@/components/app/AppShell'
import TenantGate from '@/components/app/TenantGate'
import PageLoader from '@/components/app/PageLoader'
import OfflineAccessBlocked from '@/components/app/OfflineAccessBlocked'
import ColdLaunchTenantTreePresentation from '@/components/cold-launch/ColdLaunchTenantTreePresentation'
import { useSyncBootstrap } from '@/app/useSyncBootstrap'
import { useSafeAsyncTask } from '@/hooks/useSafeAsyncTask'
import { PushNotificationRuntime } from '@/components/notifications/PushNotificationRuntime'
import { isInvalidSessionError } from '@/auth/sessionErrors'
import { canUseAndroidNativeSqlite } from '@/lib/native/capacitor'
import { InactivityNudge } from '@/components/guidance/GuidanceTip'
import { registerAppNavigator } from '@/lib/appNavigation'
import { suspendGuidanceSurface, isGuidanceSurfaceSuspended } from '@/domain/guidance/guidanceEngine'
import AndroidBackHandler from '@/components/app/AndroidBackHandler'
import NativeAuthRedirect from '@/components/app/NativeAuthRedirect'
import BiometricGate from '@/components/app/BiometricGate'
import { useAppUpdate } from '@/hooks/useAppUpdate'
import { AppUpdateProvider } from '@/contexts/AppUpdateContext'
import UpdateGate from '@/components/app/UpdateGate'
import { ReleaseNotificationsProvider } from '@/hooks/useReleaseNotifications'
import WebAppPromoBanner from '@/components/app/WebAppPromoBanner'
import CookieConsentBanner from '@/components/compliance/CookieConsentBanner'
import { isBiometricLockEnabled } from '@/lib/native/biometric'
import { isAndroidNative } from '@/lib/native/capacitor'
import { WorkspaceProvider, EntityProvider } from '@/lib/tenant/contexts'
import { triggerPostgrestExposure } from '@/domain/tenant/tenantCreation'
import type { OfflineAccessState } from '@/lib/native/offlineAccess'
import type { TenantGatePhase } from '@/domain/tenant/tenantGate'
import { isPassiveStartupPhase } from '@/domain/tenant/tenantGate'

const Login = lazy(() => import('./pages/Login'))
const NotFound = lazy(() => import("./pages/NotFound"))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const PublicDocumentViewer = lazy(() => import('./pages/PublicDocumentViewer'))
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'))

const RECOVERY_COOLDOWN_MS = 1500

let offlineAccessModulePromise: Promise<typeof import('@/lib/native/offlineAccess')> | null = null
let deviceHydrationModulePromise: Promise<typeof import('@/lib/native/deviceHydration')> | null = null

const loadOfflineAccessModule = () => {
  if (!offlineAccessModulePromise) {
    offlineAccessModulePromise = import('@/lib/native/offlineAccess')
  }
  return offlineAccessModulePromise
}

const loadDeviceHydrationModule = () => {
  if (!deviceHydrationModulePromise) {
    deviceHydrationModulePromise = import('@/lib/native/deviceHydration')
  }
  return deviceHydrationModulePromise
}

function debugAuth(...args: any[]) {}

const withBoundary = (element: React.ReactNode) => <ErrorBoundary>{element}</ErrorBoundary>

// Suspend the intrusive inactivity tip surface on module load.
// The engine and all non-intrusive guidance infrastructure remain
// fully operational — only the floating dismissible card is off.
suspendGuidanceSurface()

function AppNavigationBridge() {
  const navigate = useNavigate()
  useEffect(() => registerAppNavigator(navigate), [navigate])
  return null
}

/** Session-level inactivity guidance. Suspended — intrusive surface disabled. */
function NudgeMount() {
  const location = useLocation()
  return isGuidanceSurfaceSuspended() ? null : <InactivityNudge pathname={location.pathname} />
}

export interface Profile {
  id: string
  has_password?: boolean | null
  email?: string | null
  [key: string]: any
}

function App() {
  const [authLoading, setAuthLoading] = useState(true)
  const [offlineAccessLoading, setOfflineAccessLoading] = useState(true)
  const [offlineAccessState, setOfflineAccessState] = useState<OfflineAccessState>({
    allowed: true,
    expiresAt: null,
    reason: 'not_native',
  })
  const [profileLoading, setProfileLoading] = useState(false)
  const [tenantGateLoading, setTenantGateLoading] = useState(false)
  const [tenantGatePhase, setTenantGatePhase] = useState<TenantGatePhase | null>(null)
  const [biometricGateActive, setBiometricGateActive] = useState(() => isBiometricLockEnabled() && isAndroidNative())
  const [biometricLockEnabled, setBiometricLockEnabled] = useState(() => isBiometricLockEnabled())
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [resolvedProfileUserId, setResolvedProfileUserId] = useState<string | null>(null)
  // Android mandatory-update discovery: launch + resume, throttled.
  // Non-Android contexts resolve immediately to up_to_date (no gate).
  const appUpdate = useAppUpdate({ enabled: true })

  const loadingRef = useRef(false)
  const lastUserIdRef = useRef<string | null>(null)
  const recoveringRef = useRef(false)
  const lastRecoveryAtRef = useRef(0)
  const profileRef = useRef<Profile | null>(null)
  const sessionRef = useRef<Session | null>(null)

  const { runLatest: runLatestProfileTask, cancel: cancelProfileTask } = useSafeAsyncTask()

  useEffect(() => {
    profileRef.current = profile
  }, [profile])

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  const resetAuthState = () => {
    cancelProfileTask()
    lastUserIdRef.current = null
    sessionRef.current = null
    profileRef.current = null
    setSession(null)
    setProfile(null)
    setResolvedProfileUserId(null)
    setAuthLoading(false)
    setProfileLoading(false)
    loadingRef.current = false
  }

  const clearBadSession = async (reason: string, error: any) => {
    console.warn(`Clearing bad auth state during ${reason}:`, error)
    try {
      await supabase.auth.signOut({ scope: 'local' })
    } catch (signOutError) {
      console.warn('Local sign-out cleanup failed:', signOutError)
    } finally {
      resetAuthState()
    }
  }

  const resolveSessionSafely = async (reason: string): Promise<Session | null> => {
    try {
      const {
        data: { session: nextSession },
        error,
      } = await supabase.auth.getSession()

      if (error) throw error
      return nextSession
    } catch (error) {
      if (isInvalidSessionError(error)) {
        await clearBadSession(reason, error)
        return null
      }

      console.error(`Session restore failed during ${reason}:`, error)

      // Preserve last known good session on transient failures.
      return sessionRef.current
    }
  }

  const refreshOfflineAccessState = async (): Promise<OfflineAccessState> => {
    if (!canUseAndroidNativeSqlite()) {
      const fallbackAccessState: OfflineAccessState = {
        allowed: true,
        expiresAt: null,
        reason: 'not_native',
      }
      setOfflineAccessState(fallbackAccessState)
      return fallbackAccessState
    }

    try {
      const { getOfflineAccessState } = await loadOfflineAccessModule()
      const nextAccessState = await getOfflineAccessState()
      setOfflineAccessState(nextAccessState)
      return nextAccessState
    } catch (error) {
      console.warn('Offline access state check failed:', error)
      const fallbackAccessState: OfflineAccessState = {
        allowed: true,
        expiresAt: null,
        reason: 'not_native',
      }
      setOfflineAccessState(fallbackAccessState)
      return fallbackAccessState
    }
  }

  const loadProfile = async (userId: string) => {
    if (!userId) return

    debugAuth('loadProfile:start', {
      userId,
      query: "supabase.from('profiles').select('*').eq('id', userId).single()",
    })

    setProfileLoading(true)
    setResolvedProfileUserId(null)

    await runLatestProfileTask<Profile | null>(
      async (signal) => {
        const { data, error } = await (supabase
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .single() as any)
          .abortSignal(signal)

        debugAuth('loadProfile:queryResult', { userId, data, error })

        if (error) throw error
        if (!data) return null

        const { data: authData } = await supabase.auth.getUser()
        const provider = authData.user?.app_metadata?.provider

        if (provider === 'email' && !data.has_password) {
          await supabase.from('profiles').update({ has_password: true }).eq('id', userId)
          return { ...data, has_password: true }
        }

        return data
      },
      {
        onSuccess: (nextProfile) => {
          debugAuth('loadProfile:onSuccess', { userId, nextProfile })
          profileRef.current = nextProfile
          setProfile(nextProfile)
          setResolvedProfileUserId(userId)

          if (canUseAndroidNativeSqlite() && typeof navigator !== 'undefined' && navigator.onLine !== false) {
            void loadDeviceHydrationModule()
              .then(({ hydrateLocalDeviceProfile }) => hydrateLocalDeviceProfile({ userId }))
              .catch((error) => {
                console.warn('Local device hydration skipped:', error)
              })
          }
        },
        onError: (err) => {
          debugAuth('loadProfile:onError', { userId, error: err })

          if (isInvalidSessionError(err)) {
            void clearBadSession('profile load', err)
            return
          }

          console.error('Profile fetch error:', err)

          // Keep old profile for same user on transient failures.
          if (profileRef.current?.id === userId) {
            setProfile(profileRef.current)
          }

          // Mark profile as resolved so route gate does not hang forever.
          setResolvedProfileUserId(userId)
        },
        onSettled: () => {
          debugAuth('loadProfile:onSettled', { userId })
          setProfileLoading(false)
          loadingRef.current = false
        },
      }
    )
  }

  const recoverAppState = async (reason: string, options: { force?: boolean } = {}) => {
    const { force = false } = options
    const now = Date.now()

    if (recoveringRef.current) return
    if (!force && now - lastRecoveryAtRef.current < RECOVERY_COOLDOWN_MS) return

    recoveringRef.current = true
    lastRecoveryAtRef.current = now

    try {
      const nextSession = await resolveSessionSafely(`lifecycle recovery (${reason})`)
      const nextUserId = nextSession?.user?.id || null
      const currentProfileUserId = profileRef.current?.id || null

      debugAuth('recoverAppState', {
        reason,
        force,
        nextUserId,
        currentProfileUserId,
        authLoading,
        profileLoading,
      })

      sessionRef.current = nextSession
      setSession(nextSession)
      lastUserIdRef.current = nextUserId || null
      setAuthLoading(false)

      if (!nextUserId) {
        cancelProfileTask()
        profileRef.current = null
        setProfile(null)
        setResolvedProfileUserId(null)
        setProfileLoading(false)
        loadingRef.current = false
        return
      }

      const shouldReloadProfile =
        !profileRef.current ||
        currentProfileUserId !== nextUserId ||
        loadingRef.current

      if (shouldReloadProfile) {
        cancelProfileTask()
        loadingRef.current = true
        await loadProfile(nextUserId)
      } else {
        setProfileLoading(false)
        loadingRef.current = false
      }
    } catch (error) {
      console.error('Lifecycle recovery error:', error)
    } finally {
      setAuthLoading(false)
      recoveringRef.current = false
    }
  }

  const { runSyncBootstrap } = useSyncBootstrap({
    refreshOfflineAccessState,
    recoverAppState,
    debug: debugAuth,
  })

  useEffect(() => {
    let isActive = true
    let subscription: Subscription | null = null

    const handleAuthStateChange = async (event: AuthChangeEvent, nextSession: Session | null) => {
      if (!isActive) return

      const nextUserId = nextSession?.user?.id || null
      const previousUserId = lastUserIdRef.current
      const isSameUserSession = !!previousUserId && previousUserId === nextUserId

      debugAuth('onAuthStateChange', {
        event,
        sessionUserId: nextSession?.user?.id || null,
        sessionEmail: nextSession?.user?.email || null,
        previousUserId,
        nextUserId,
      })

      if (event === 'SIGNED_OUT') {
        resetAuthState()
        return
      }

      if ((event as string) === 'INITIAL_SESSION') {
        sessionRef.current = nextSession
        setSession(nextSession)
        lastUserIdRef.current = nextUserId

        if (!nextUserId) {
          setAuthLoading(false)
          setProfileLoading(false)
          setResolvedProfileUserId(null)
        }

        return
      }

      if (event === 'TOKEN_REFRESHED') {
        sessionRef.current = nextSession
        setSession(nextSession)
        lastUserIdRef.current = nextUserId
        setAuthLoading(false)
        return
      }

      if ((event as string) === 'TOKEN_REFRESH_FAILED') {
        await clearBadSession('token refresh failure', new Error('Supabase token refresh failed'))
        return
      }

      if (event === 'SIGNED_IN') {
        sessionRef.current = nextSession
        setSession(nextSession)
        lastUserIdRef.current = nextUserId

        if (!nextUserId) {
          resetAuthState()
          return
        }

        const shouldHydrateProfile =
          !profileRef.current ||
          profileRef.current.id !== nextUserId ||
          loadingRef.current

        // Ignore same-session SIGNED_IN re-emits during resume/reconnect.
        if (isSameUserSession && !shouldHydrateProfile) {
          setAuthLoading(false)
          return
        }

        setResolvedProfileUserId(null)

        setAuthLoading(true)
        loadingRef.current = true
        await loadProfile(nextUserId)
        setAuthLoading(false)
        return
      }

      if (event === 'USER_UPDATED' && nextUserId) {
        sessionRef.current = nextSession
        setSession(nextSession)
        lastUserIdRef.current = nextUserId
        await loadProfile(nextUserId)
        return
      }

      sessionRef.current = nextSession
      setSession(nextSession)
      lastUserIdRef.current = nextUserId
    }

    const init = async () => {
      setAuthLoading(true)

      try {
        const nextAccessState = await refreshOfflineAccessState()
        if (!isActive || !nextAccessState.allowed) return

        const restoredSession = await resolveSessionSafely('app bootstrap')
        if (!isActive) return

        sessionRef.current = restoredSession
        setSession(restoredSession)
        lastUserIdRef.current = restoredSession?.user?.id || null

        if (restoredSession?.user?.id) {
          loadingRef.current = true
          await loadProfile(restoredSession.user.id)
        } else {
          profileRef.current = null
          setProfile(null)
          setResolvedProfileUserId(null)
        }

        await runSyncBootstrap('app bootstrap')

        // Recovery: process any pending PostgREST schema exposures
        // Non-blocking — external cron handles anything missed
        triggerPostgrestExposure().catch(() => {})
      } finally {
        if (isActive) {
          setAuthLoading(false)
          setOfflineAccessLoading(false)
        }
      }

      const { data } = supabase.auth.onAuthStateChange((event, nextSession) => {
        setTimeout(() => {
          void handleAuthStateChange(event, nextSession)
        }, 0)
      })

      subscription = data.subscription
    }

    void init()

    return () => {
      isActive = false
      cancelProfileTask()
      subscription?.unsubscribe()
    }
  }, [cancelProfileTask])

  useEffect(() => {
    debugAuth('profileState', profile)
  }, [profile])

  // Stable identity: BiometricGate depends on this callback for its
  // verification lifecycle. An inline closure would recreate it on every
  // App render and retrigger biometric verification after a successful
  // unlock. Behavior is unchanged: sign out locally on auth failure.
  const handleBiometricAuthFailure = useCallback(() => {
    void supabase.auth.signOut({ scope: 'local' })
  }, [])

  const currentSessionUserId = session?.user?.id || null
  const profileResolvedForCurrentSession =
    !currentSessionUserId || resolvedProfileUserId === currentSessionUserId
  const waitingForProfileResolution =
    !!currentSessionUserId && (!profileResolvedForCurrentSession || profileLoading)
  const updateGateBlocked = isAndroidNative() && appUpdate.state.status === 'blocked'
  const shouldAwaitTenantGateReport =
    !!session &&
    !waitingForProfileResolution &&
    offlineAccessState.allowed &&
    !updateGateBlocked &&
    !biometricGateActive &&
    tenantGatePhase === null
  const showColdLaunch =
    authLoading ||
    profileLoading ||
    offlineAccessLoading ||
    waitingForProfileResolution ||
    tenantGateLoading ||
    shouldAwaitTenantGateReport ||
    // Passive provisioning runs under Cold Launch: ProvisioningProgress
    // stays mounted (polling continues) while its card stays covered.
    // Actionable phases (approval, failures, creation flows) are excluded
    // by isPassiveStartupPhase and keep their own screens.
    isPassiveStartupPhase(tenantGatePhase)

  useEffect(() => {
    if (!session || waitingForProfileResolution || !offlineAccessState.allowed || updateGateBlocked) {
      setTenantGatePhase(null)
      setTenantGateLoading(false)
    }
  }, [offlineAccessState.allowed, session, updateGateBlocked, waitingForProfileResolution])

  useEffect(() => {
    debugAuth('routeGate', {
      sessionUserId: currentSessionUserId,
      sessionEmail: session?.user?.email || null,
      resolvedProfileUserId,
      profile,
      authLoading,
      profileLoading,
      waitingForProfileResolution,
    })
  }, [
    authLoading,
    currentSessionUserId,
    profile,
    profileLoading,
    resolvedProfileUserId,
    session?.user?.email,
    waitingForProfileResolution,
  ])

  return (
    <AppUpdateProvider value={appUpdate}>
    <ReleaseNotificationsProvider>
    <>
      <BrowserRouter>
        <AppNavigationBridge />
        <PushNotificationRuntime userId={profile?.id} />
        <Toaster />
        <NativeFeedbackRenderer />
        <NudgeMount />
        {!isAndroidNative() && <WebAppPromoBanner />}
        <CookieConsentBanner />
        {isAndroidNative() && (
          <>
            <AndroidBackHandler />
            <NativeAuthRedirect />
          </>
        )}
        <Suspense fallback={<PageLoader variant="startup" tipPathname="/" />}>
          <Routes>
            <Route path="/reset-password" element={withBoundary(<ResetPassword />)} />
            <Route path="/shared/:token" element={withBoundary(<PublicDocumentViewer />)} />
            <Route path="/privacy-policy" element={withBoundary(<PrivacyPolicy />)} />
            <Route
              path="/*"
              element={
                isAndroidNative() && appUpdate.state.status === 'blocked' ? (
                  // Mandatory-update gate: deadline expired. Both update
                  // paths stay functional; normal usage is paused.
                  // Android-native only: web sessions never enter this gate.
                  withBoundary(<UpdateGate update={appUpdate} />)
                ) : !session
                  ? !offlineAccessState.allowed
                    ? withBoundary(<OfflineAccessBlocked accessState={offlineAccessState as any} />)
                    : offlineAccessLoading
                      ? (showColdLaunch ? null : withBoundary(<PageLoader variant="startup" tipPathname="/" />))
                      : withBoundary(<Login />)
                  : waitingForProfileResolution
                    ? (showColdLaunch ? null : withBoundary(<PageLoader variant="startup" tipPathname="/" />))
                    : !offlineAccessState.allowed
                      ? withBoundary(<OfflineAccessBlocked accessState={offlineAccessState as any} />)
                      : withBoundary(
                           <BiometricGate
                             enabled={biometricLockEnabled}
                             onAuthFailure={handleBiometricAuthFailure}
                             onGatedChange={setBiometricGateActive}
                           >
                            <WorkspaceProvider userId={session.user.id}>
                              <EntityProvider>
                                <TenantGate
                                  onLoadingChange={setTenantGateLoading}
                                  onPhaseChange={setTenantGatePhase}
                                >
                                  <AppShell
                                    session={session}
                                    profile={profile}
                                    onProfileUpdate={() => loadProfile(session.user.id)}
                                  />
                                </TenantGate>
                              </EntityProvider>
                            </WorkspaceProvider>
                          </BiometricGate>
                        )
              }
            />
            <Route path="*" element={withBoundary(<NotFound />)} />
          </Routes>
        </Suspense>
      </BrowserRouter>
      {showColdLaunch ? <ColdLaunchTenantTreePresentation tipPathname="/" /> : null}
    </>
    </ReleaseNotificationsProvider>
    </AppUpdateProvider>
  )
}

export default App
