import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const here = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(here, '../../..')

/**
 * Isolated harness server for the two visual-regression surfaces.
 *
 * Only the modules that would touch the network, auth, or persisted state are
 * aliased to mocks; everything else is the real production component tree.
 */
export default defineConfig({
  root: here,
  plugins: [react()],
  resolve: {
    alias: [
      { find: /^@\/supabase$/, replacement: path.join(here, 'mocks/supabase.ts') },
      { find: /^@\/pages\/settings\/bolu-provider\/api$/, replacement: path.join(here, 'mocks/bolu-provider-api.ts') },
      { find: /^@\/lib\/ai-assistant\/hooks\/useBoluConversations$/, replacement: path.join(here, 'mocks/use-bolu-conversations.ts') },
      { find: /^@\/lib\/ai-assistant\/hooks\/useBoluThread$/, replacement: path.join(here, 'mocks/use-bolu-thread.ts') },
      { find: /^@\/lib\/tenant\/contexts$/, replacement: path.join(here, 'mocks/tenant-contexts.ts') },
      { find: /^@\/lib\/tenant\/entityContext$/, replacement: path.join(here, 'mocks/entity-context.ts') },
      { find: /^@\/lib\/feedback$/, replacement: path.join(here, 'mocks/feedback.ts') },
      { find: /^@\/lib\/errorRegistry$/, replacement: path.join(here, 'mocks/error-registry.ts') },
      { find: '@', replacement: path.join(projectRoot, 'src') },
    ],
  },
  css: {
    // Reuse the app's Tailwind + autoprefixer pipeline instead of duplicating it.
    postcss: projectRoot,
  },
  cacheDir: path.join(projectRoot, 'node_modules/.vite-visual'),
  server: {
    port: 5198,
    strictPort: true,
    fs: { allow: [projectRoot] },
  },
})
