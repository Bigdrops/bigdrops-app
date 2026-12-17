import { useState, useEffect } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabase'
import Layout from '../components/Layout'
import { TeamSettingsSection } from './settings/AdminSettingsSection'
import { WorkspaceSwitchSection } from './settings/WorkspaceSwitchSection'
import { buildGroups, isLiveSettingsSection, type LiveSettingsSection } from './settings/settings-config'
import type { SettingsSession } from './settings/settings-types'
import { SettingsShell } from '@/components/settings/SettingsShell'
import { useWorkspace, useEntity } from '@/lib/tenant/contexts'
import { useSettings } from '@/hooks/useSettings'
import { useTeamMembers } from '@/hooks/useTeamMembers'
import { useThemePreferenceContext } from '@/contexts/ThemePreferenceContext'
import { runThemeTransition } from '@/lib/themeTransition'
import { feedback } from '@/lib/feedback'

import { UserSettingsSection } from './settings/UserSettingsSection'
import NotificationSettingsPage from './settings/NotificationSettingsPage'
import { DashboardSettingsSection } from './settings/DashboardSettingsSection'
import { DeviceSettingsSection } from './settings/DeviceSettingsSection'
import { CompanyManageSection } from './settings/CompanyManageSection'
import { CompanySettingsSection } from './settings/CompanySettingsSection'
import { BrandingSettingsSection } from './settings/BrandingSettingsSection'
import { BankingSettingsSection } from './settings/BankingSettingsSection'
import { SignatoriesSettingsSection } from './settings/SignatoriesSettingsSection'
import { DocumentPrefixesSettingsSection } from './settings/DocumentPrefixesSettingsSection'
import { ArchivesSettingsSection } from './settings/ArchivesSettingsSection'
import { AppThemeSettingsSection } from './settings/AppThemeSettingsSection'
import { SecuritySettingsSection } from './settings/SecuritySettingsSection'
import { SoundSettingsSection } from './settings/SoundSettingsSection'
import { AppUpdateSettingsSection } from './settings/AppUpdateSettingsSection'
import { LocalAISettingsSection } from './settings/LocalAISettingsSection'
import { BoluProviderSettingsSection } from './settings/BoluProviderSettingsSection'
import SystemLogsSettingsSection from './settings/SystemLogsSettingsSection'

export default function Settings() {
  const [searchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const sectionParam = searchParams.get('section') as LiveSettingsSection | null
  const [session, setSession] = useState<SettingsSession>(null)
  const [active, setActive] = useState<LiveSettingsSection | null>(() => {
    const param = new URLSearchParams(window.location.search).get('section') as LiveSettingsSection | null
    return param && isLiveSettingsSection(param) ? param : null
  })
  const [showRoles, setShowRoles] = useState(false)
  const { workspace } = useWorkspace()

  useEffect(() => {
    if (sectionParam && isLiveSettingsSection(sectionParam)) {
      setActive(sectionParam)
    } else if (!sectionParam) {
      setActive(null)
    }
  }, [sectionParam])
  useEffect(() => {
    let mounted = true
    void supabase.auth.getSession().then(({ data }) => { if (mounted) setSession(data.session) })
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next))
    return () => { mounted = false; data.subscription.unsubscribe() }
  }, [])
  const handleLogsBack = () => {
    const from = (location.state as { from?: unknown } | null)?.from
    const historyIndex = typeof window !== 'undefined' ? Number(window.history.state?.idx ?? 0) : 0
    if (typeof from === 'string' && from.length > 0 && historyIndex > 0) {
      navigate(-1)
      return
    }
    setActive(null)
    navigate('/settings', { replace: true })
  }

  return <Layout title="Settings" session={session} hidePageHeader contentClassName="!p-0">
    <SettingsContent
      key={workspace?.id ?? 'no-workspace'}
      session={session}
      active={active}
      setActive={setActive}
      showRoles={showRoles}
      setShowRoles={setShowRoles}
      onLogsBack={handleLogsBack}
    />
  </Layout>
}

function SettingsContent({ session, active, setActive, showRoles, setShowRoles, onLogsBack }: {
  session: SettingsSession
  active: LiveSettingsSection | null
  setActive: (id: LiveSettingsSection | null) => void
  showRoles: boolean
  setShowRoles: (open: boolean) => void
  onLogsBack: () => void
}) {
  const { workspace, activeWorkspaces, isLoading: workspaceLoading, error: workspaceError } = useWorkspace()
  const { entity, entities, isLoading: entityLoading, error: entityError } = useEntity()
  const { settings } = useSettings()
  const team = useTeamMembers(workspace?.id ?? null, session?.user.id ?? null)
  const { preference, save } = useThemePreferenceContext()
  const dark = preference.themeMode === 'dark' || (preference.themeMode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  const wsName = workspaceLoading ? 'Loading…' : workspaceError ? 'Unavailable' : workspace?.name ?? '—'
  const activeCoName = settings?.company_name?.trim() || entity?.name || '—'
  const coName = entityLoading ? 'Loading…' : entityError ? 'Unavailable' : activeCoName
  
  // Note: For a real app, isAdmin and isOperator would be fetched from auth claims or context.
  // Passing true for now to preserve the full inventory explicitly as requested.
  const isAdmin = true
  const isOperator = true

  const groups = buildGroups(isAdmin, isOperator).map(group => ({ ...group, items: group.items.map(item => {
    if (item.id === 'workspace-switch') return { ...item, desc: `Current: ${wsName}`, count: workspaceLoading || workspaceError ? undefined : activeWorkspaces.length }
    if (item.id === 'company-manage') return { ...item, desc: `Current: ${coName}`, count: entityLoading || entityError ? undefined : entities.length }
    if (item.id === 'team') return { ...item, desc: team.loading ? 'Loading members…' : team.error ? 'Members unavailable' : `${team.members.length} members`, count: team.loading || team.error ? undefined : team.members.length }
    return item
  }) }))

  return <SettingsShell groups={groups} activeSection={active} setActiveSection={id => { setShowRoles(false); setActive(id) }} workspaceName={wsName} companyName={coName}
    detailTitle={active === 'team' && showRoles ? 'Roles & Access' : active === 'bolu-provider' ? 'Bolu AI Infrastructure' : undefined}
    onBack={active === 'team' && showRoles ? () => setShowRoles(false) : active === 'system-logs' ? onLogsBack : undefined}
    backAriaLabel={active === 'system-logs' ? 'Back' : undefined}
    dark={dark} onToggleTheme={() => { runThemeTransition(() => { void save({ themeMode: dark ? 'light' : 'dark' }).catch(error => feedback.error(String(error))) }) }}>
    
    {active === 'user' && <UserSettingsSection session={session} onToast={(msg) => feedback.success(msg)} />}
    {active === 'notifications' && <NotificationSettingsPage />}
    {active === 'dashboard' && <DashboardSettingsSection />}
    {active === 'workspace-switch' && <WorkspaceSwitchSection />}
    {active === 'team' && <TeamSettingsSection key={entity?.id ?? 'no-company'} session={session} team={team} showRoles={showRoles} setShowRoles={setShowRoles} />}
    {active === 'devices' && <DeviceSettingsSection />}
    {active === 'company-manage' && <CompanyManageSection />}
    {active === 'company' && <CompanySettingsSection />}
    {active === 'branding' && <BrandingSettingsSection />}
    {active === 'banking' && <BankingSettingsSection />}
    {active === 'signatories' && <SignatoriesSettingsSection />}
    {active === 'prefixes' && <DocumentPrefixesSettingsSection />}
    {active === 'archives' && <ArchivesSettingsSection />}
    {active === 'theme' && <AppThemeSettingsSection userId={session?.user?.id} />}
    {active === 'security' && <SecuritySettingsSection />}
    {active === 'sound' && <SoundSettingsSection />}
    {active === 'local-ai' && <LocalAISettingsSection />}
    {active === 'bolu-provider' && <BoluProviderSettingsSection />}
    {active === 'app-update' && <AppUpdateSettingsSection />}
    {active === 'system-logs' && <SystemLogsSettingsSection />}
    {active === 'tenant-debug' && <div className="p-8 text-center text-sm text-bd-text-muted">Tenant Diagnostics Environment (Operator Only)</div>}
  </SettingsShell>
}
