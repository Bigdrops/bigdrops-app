/**
 * Sidebar Design Lab — mock content.
 *
 * DESIGN PROTOTYPE ONLY. Nothing in this file registers a route, a permission,
 * or a business capability. Every label below mirrors a BOUXRE navigation label
 * that already exists in `src/components/layout/navData.ts`; the routes are
 * carried as descriptive metadata only and are deliberately NOT navigated to by
 * the prototype, so no unreachable or invented production path is exposed.
 *
 * If a label does not exist in navData today, it is not here.
 */

import {
  ArrowDownToLine,
  BarChart3,
  Building2,
  Calculator,
  ClipboardCheck,
  ClipboardList,
  FileSignature,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Mail,
  Package,
  Receipt,
  Settings,
  ShoppingCart,
  Truck,
  Users,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

/** A tab on the icon rail: a workspace area, or a direct action. */
export interface LabRailItem {
  id: string
  label: string
  icon: LucideIcon
  /** Draws a small attention dot, mirroring Panelo's unread marker. */
  dot?: boolean
  /** Rendered as a round action chip rather than a space. */
  action?: boolean
}

/** A page inside the panel. `detail` feeds the sample content area. */
export interface LabPage {
  id: string
  label: string
  icon: LucideIcon
  count?: number
  /** Descriptive only — never used for router navigation in the prototype. */
  routeHint: string
  detail: {
    eyebrow: string
    description: string
    metricLabel: string
    metricValue: string
    metricDelta: string
    metricTone: 'up' | 'down' | 'flat'
  }
}

/** A collapsible group of pages under the main navigation. */
export interface LabGroup {
  id: string
  label: string
  items: LabPage[]
}

/** A titled, scrollable list of secondary entries (Panelo's `sections`). */
export interface LabSectionItem {
  id: string
  label: string
  count?: number
}

export interface LabSection {
  id: string
  label: string
  addLabel?: string
  items: LabSectionItem[]
}

/* -------------------------------------------------------------------------- */
/* Rail                                                                       */
/* -------------------------------------------------------------------------- */

export const LAB_RAIL_GROUPS: LabRailItem[][] = [
  [
    { id: 'new', label: 'New record', icon: ShoppingCart, action: true },
    { id: 'home', label: 'Workspace', icon: LayoutDashboard },
  ],
  [
    { id: 'clients', label: 'Clients', icon: Users, dot: true },
    { id: 'suppliers', label: 'Suppliers', icon: Building2 },
  ],
  [
    { id: 'projects', label: 'Projects', icon: FolderKanban },
  ],
]

export const LAB_RAIL_FOOTER: LabRailItem[] = [
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'item-library', label: 'Item Library', icon: Package },
]

/* -------------------------------------------------------------------------- */
/* Panel navigation                                                           */
/* -------------------------------------------------------------------------- */

/** Sales pages — these are the workspace's most-used destinations. */
export const LAB_PAGES: LabPage[] = [
  {
    id: 'invoices',
    label: 'Invoices',
    icon: Receipt,
    count: 12,
    routeHint: '/invoices',
    detail: {
      eyebrow: 'Revenue',
      description: 'Create, send, collect, and reconcile client invoices.',
      metricLabel: 'Outstanding',
      metricValue: '₦4.28M',
      metricDelta: '8 overdue',
      metricTone: 'down',
    },
  },
  {
    id: 'quotations',
    label: 'Quotations',
    icon: FileSignature,
    count: 5,
    routeHint: '/quotations',
    detail: {
      eyebrow: 'Pre-sales',
      description: 'Prepare pricing and convert quotations when approved.',
      metricLabel: 'Awaiting approval',
      metricValue: '₦1.9M',
      metricDelta: '3 in review',
      metricTone: 'flat',
    },
  },
  {
    id: 'csr',
    label: 'CSR',
    icon: ClipboardCheck,
    routeHint: '/csr',
    detail: {
      eyebrow: 'Service',
      description: 'Track customer service reports and client sign-off.',
      metricLabel: 'Open reports',
      metricValue: '7',
      metricDelta: '2 need sign-off',
      metricTone: 'flat',
    },
  },
  {
    id: 'waybills',
    label: 'Waybills',
    icon: Truck,
    routeHint: '/waybills',
    detail: {
      eyebrow: 'Dispatch',
      description: 'Manage dispatch and capture proof of delivery.',
      metricLabel: 'In transit',
      metricValue: '4',
      metricDelta: '1 delayed',
      metricTone: 'down',
    },
  },
]

/** Pre-sales and procurement, shown as collapsible groups. */
export const LAB_GROUPS: LabGroup[] = [
  {
    id: 'presales',
    label: 'Pre-sales',
    items: [
      {
        id: 'rfqs',
        label: 'RFQ',
        icon: FileText,
        routeHint: '/rfqs',
        detail: {
          eyebrow: 'Sourcing',
          description: 'Source vendor pricing for procurement items.',
          metricLabel: 'Open RFQs',
          metricValue: '6',
          metricDelta: '2 unquoted',
          metricTone: 'flat',
        },
      },
      {
        id: 'cps_sheets',
        label: 'Cost & Pricing Sheets',
        icon: ClipboardList,
        routeHint: '/cost-pricing-sheets',
        detail: {
          eyebrow: 'Sourcing',
          description: 'Build and review pre-sales cost and pricing sheets.',
          metricLabel: 'Active sheets',
          metricValue: '3',
          metricDelta: 'margin 24%',
          metricTone: 'up',
        },
      },
    ],
  },
  {
    id: 'procurement',
    label: 'Procurement',
    items: [
      {
        id: 'purchase_orders',
        label: 'Purchase Orders',
        icon: ShoppingCart,
        routeHint: '/purchase-orders',
        detail: {
          eyebrow: 'Procurement',
          description: 'Issue procurement commitments to suppliers.',
          metricLabel: 'Committed',
          metricValue: '₦2.10M',
          metricDelta: '5 open PO',
          metricTone: 'flat',
        },
      },
    ],
  },
]

/** Everything behind "More", in groups split by a rule. */
export const LAB_MORE_GROUPS: LabPage[][] = [
  [
    {
      id: 'letters',
      label: 'Letters',
      icon: Mail,
      routeHint: '/letters',
      detail: {
        eyebrow: 'Correspondence',
        description: 'Official correspondence and notices.',
        metricLabel: 'Drafts',
        metricValue: '2',
        metricDelta: 'none sent today',
        metricTone: 'flat',
      },
    },
    {
      id: 'compliance',
      label: 'Compliance Hub',
      icon: ClipboardCheck,
      routeHint: '/compliance',
      detail: {
        eyebrow: 'Governance',
        description: 'Approvals, policy logs, and audit trail.',
        metricLabel: 'Pending approvals',
        metricValue: '3',
        metricDelta: '1 escalated',
        metricTone: 'down',
      },
    },
    {
      id: 'receipts',
      label: 'Receipts',
      icon: Receipt,
      routeHint: '/receipts',
      detail: {
        eyebrow: 'Finance',
        description: 'View payment receipts and download PDFs.',
        metricLabel: 'This month',
        metricValue: '31',
        metricDelta: '₦3.1M collected',
        metricTone: 'up',
      },
    },
  ],
  [
    {
      id: 'tax',
      label: 'Tax',
      icon: Calculator,
      routeHint: '/tax',
      detail: {
        eyebrow: 'Finance',
        description: 'CIT computations and journal entries.',
        metricLabel: 'Next filing',
        metricValue: '18 Feb',
        metricDelta: 'on track',
        metricTone: 'up',
      },
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: Settings,
      routeHint: '/settings',
      detail: {
        eyebrow: 'Workspace',
        description: 'Roles, preferences, notifications, and workspace controls.',
        metricLabel: 'Active members',
        metricValue: '6',
        metricDelta: '2 roles defined',
        metricTone: 'flat',
      },
    },
  ],
]

/** Secondary lists under the pages — Panelo's `sections`. */
export const LAB_SECTIONS: LabSection[] = [
  {
    id: 'recent-clients',
    label: 'Recent clients',
    addLabel: 'Add client',
    items: [
      { id: 'c-leventis', label: 'Leventis Logistics', count: 4 },
      { id: 'c-northgate', label: 'Northgate Fabrication', count: 2 },
      { id: 'c-zaria', label: 'Zaria Agro Supply', count: 7 },
      { id: 'c-pinnacle', label: 'Pinnacle Electricals', count: 1 },
      { id: 'c-ojota', label: 'Ojota Steel Works', count: 3 },
    ],
  },
  {
    id: 'saved-views',
    label: 'Saved views',
    items: [
      { id: 'v-overdue', label: 'Overdue invoices', count: 8 },
      { id: 'v-month', label: 'This month', count: 24 },
      { id: 'v-draft', label: 'Drafts to review' },
    ],
  },
]

/* -------------------------------------------------------------------------- */
/* Account / workspace identity (mock)                                        */
/* -------------------------------------------------------------------------- */

export const LAB_WORKSPACE = {
  name: 'BOUXRE Workspace',
  company: 'Leventis Logistics Ltd',
  companyInitial: 'L',
  role: 'Administrator',
  user: {
    name: 'Amaka Obi',
    email: 'amaka@leventis.ng',
    initials: 'AO',
  },
} as const

export const LAB_ACCOUNT_ACTIONS = [
  'Workspace settings',
  'Company profile',
  'Switch company',
  'Sign out',
] as const
