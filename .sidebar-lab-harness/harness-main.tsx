/**
 * Throwaway verification harness for the Sidebar Design Lab.
 *
 * Renders the REAL prototype components (`src/components/design-lab/sidebar-lab/`
 * and `src/pages/SidebarLabExperiment.tsx`) with no Supabase, no auth, and no
 * router, so the four viewport classes can be inspected without a live login.
 * Deleted after verification; not part of the deliverable.
 */
import React from 'react'
import { createRoot } from 'react-dom/client'
import '../src/index.css'
import SidebarLabExperiment from '../src/pages/SidebarLabExperiment'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <SidebarLabExperiment />
  </React.StrictMode>,
)
