import type { LucideIcon } from 'lucide-react'
import { Clapperboard, ClipboardList, Cpu, Eye, FileText, LayoutDashboard, Network, PanelsTopLeft, Smartphone, Sparkles } from 'lucide-react'

export interface DesignLabPreview {
  id: string
  name: string
  eyebrow: string
  description: string
  route: string
  icon: LucideIcon
  capabilities: readonly string[]
}

export const DESIGN_LAB_PREVIEWS: DesignLabPreview[] = [
  {
    id: 'onboarding-v2',
    name: 'Onboarding Experience',
    eyebrow: 'Onboarding',
    description: 'Themes, appearance, login and signup.',
    route: '/photohero-preview',
    icon: PanelsTopLeft,
    capabilities: ['Themes', 'Light/Dark', 'Login', 'Signup'],
  },
  {
    id: 'onboarding-v4-source',
    name: 'Onboarding Experience V4',
    eyebrow: 'Onboarding',
    description: 'Source-led adaptation of the outsourced ultimate onboarding prototype.',
    route: '/design-lab/onboarding-v4',
    icon: Sparkles,
    capabilities: ['Source HTML', '5 themes', 'Light/Dark', '6 viewports', 'Auth preview'],
  },
  {
    id: 'onboarding-v5-cinematic',
    name: 'Onboarding Experience V5',
    eyebrow: 'Onboarding',
    description: 'Cinematic business story with animated operations, logistics and field service.',
    route: '/design-lab/onboarding-v5',
    icon: Clapperboard,
    capabilities: ['Cinematic story', '5 themes', 'Light/Dark', '6 viewports', 'Auth preview'],
  },
  {
    id: 'dashboard-theme',
    name: 'Dashboard Theme Experiment',
    eyebrow: 'Dashboard',
    description: 'The live dashboard structure under every Design Lab theme.',
    route: '/design-lab/dashboard-theme',
    icon: LayoutDashboard,
    capabilities: ['5 themes', 'Light/Dark', '5 viewports'],
  },
  {
    id: 'invoice-theme',
    name: 'Invoice Form Theme Experiment',
    eyebrow: 'Invoice',
    description: 'The live invoice form under every Design Lab theme.',
    route: '/design-lab/invoice-theme',
    icon: FileText,
    capabilities: ['5 themes', 'Light/Dark', '5 viewports'],
  },
  {
    id: 'csr-theme',
    name: 'Customer Service Report',
    eyebrow: 'CSR',
    description: 'Explore the CSR form with Design Lab themes and responsive layouts.',
    route: '/design-lab/csr-theme',
    icon: ClipboardList,
    capabilities: ['5 themes', 'Light/Dark', '6 viewports', 'Form preview'],
  },
  {
    id: 'cold-launch-tree',
    name: 'Cold Launch Tenant Tree',
    eyebrow: 'Startup',
    description: 'Production tenant-tree boot presentation with theme, network, and layout simulation.',
    route: '/design-lab/cold-launch',
    icon: Network,
    capabilities: ['Tenant tree', '5 themes', 'Light/Dark', 'Network states', 'Quick Tips'],
  },
  {
    id: 'android-update',
    name: 'Android Update Experience',
    eyebrow: 'Android',
    description: 'Proposed Android update dialog: countdown, download progress, install, and release notes.',
    route: '/design-lab/android-update',
    icon: Smartphone,
    capabilities: ['4 states', 'Live countdown', 'Simulated transfer', 'Light/Dark', '6 viewports'],
  },
  {
    id: 'bolu-infra',
    name: 'Bolu AI Infrastructure',
    eyebrow: 'Infrastructure',
    description: 'Three mobile-first architectural designs for Bolu AI routing, models, and controls.',
    route: '/design-lab/bolu-infra',
    icon: Cpu,
    capabilities: ['3 approaches', '5 themes', 'Light/Dark', '6 viewports', 'Mock data'],
  },
  {
    id: 'document-peek',
    name: 'Document Peek',
    eyebrow: 'Interaction',
    description:
      'Two long-press preview designs for document lists: an anchored peek card and a thumb-first peek sheet.',
    route: '/design-lab/document-peek',
    icon: Eye,
    capabilities: ['2 designs', 'Long-press', '6 viewports', 'Mock data'],
  },
  {
    id: 'sidebar-lab',
    name: 'Sidebar Design Lab',
    eyebrow: 'Navigation',
    description:
      'Isolated evaluation of a rail-and-panel sidebar inspired by Panelo ResourceSidebar, against production navigation.',
    route: '/design-lab/sidebar-lab',
    icon: PanelsTopLeft,
    capabilities: ['Rail + panel', 'Collapsible groups', 'Mobile sheet', '4 viewports', 'Mock data'],
  },
]
