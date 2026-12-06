# Panelo Sidebar `add` Investigation — 2026-12-05

**Scope:** read-only. Both `add` commands were run with `--dry-run` only; the worktree was unchanged (git status identical before and after). Registry payloads were fetched to `/tmp` (since deleted) and never written into `src/`.

Commands under investigation (from the shared chat), not `@shadcn/sidebar`:

```bash
bunx --bun shadcn@latest add @panelo/sidebars-4-base
bunx --bun shadcn@latest add @panelo/sidebars-3-base
```

## Verified Results

| | `@panelo/sidebars-4-base` | `@panelo/sidebars-3-base` |
| :--- | :--- | :--- |
| Type | Workspace Sidebar (`registry:block`) | Resource Sidebar (`registry:block`) |
| Files | **8, all new** | **11, all new** |
| Overwrites | **none** | **none** |
| Dependencies | `@base-ui/react@^1.9.0`, `@keyline-icons/react@^2.9.0`, `clsx@^2.1.1`, `tailwind-merge@^3.6.0`, `lucide-react@^1.73.0` | same five |
| CSS | **102 variables added to `src/index.css`** | **102 variables added to `src/index.css`** |

4-base files: `src/components/panelo-ui/{lib/utils.ts, lib/slot.ts, base/button.tsx, base/menu.tsx, ui/dropdown-menu.tsx, blocks/sidebars/two/{data.ts, index.tsx, sidebar.tsx}}`.

3-base files: same tree plus `base/scroll-area.tsx`, `base/tooltip.tsx`, `ui/scroll-area.tsx`, `ui/tooltip.tsx`, and `blocks/sidebars/one/*` instead of `two/*`.

Both are fully additive and removable: nothing under `src/components/ui/` is touched, unlike `@shadcn/sidebar`, which would overwrite six customized files here.

## Why the Commands Work Without a `@panelo` Entry

`components.json` only registers `@componentry`, `@unlumen-ui`, `@pdfcn`. `@panelo` still resolves because shadcn's registry index maps it:

```
GET https://ui.shadcn.com/r/registries.json
 → {"name":"@panelo","homepage":"https://www.paneloui.com",
    "url":"https://www.paneloui.com/r/{name}.json", "itemCount":38, ...}
```

A made-up namespace (`@nope-such-registry/button`) fails with "Add the registry configuration under `registries`…". So the index is the mechanism — not a project-level entry. No `components.json` change is required to add these blocks.

## Blockers

### 1. Base UI runtime, alongside Radix

The block files themselves import Panelo's own wrappers (not `@base-ui/react` directly), but the wrappers pull it in: `base-button` → `@base-ui/react/button`, `base-menu` → `@base-ui/react/{menu, merge-props, types}`. So installing either block adds `@base-ui/react@^1.9.0` next to the project's `radix-ui@1.4.3` and the `radix-mira` style — two primitives with different state conventions (Base UI `data-open` / `data-closed` / `data-starting-style` / `data-ending-style` vs Radix `data-state`). The CSS animations here are written against Radix `data-state`.

Consequences: new primitive runtime in the bundle, a second overlay/portal/focus stack, and one more thing to review under the four-viewport standard.

### 2. Tailwind v4 syntax / v4 `@theme` in a Tailwind 3.4 project

Measured in the fetched payload:

- `sidebars-4-base/sidebar.tsx`: **2×** `bg-linear-*` (`bg-linear-to-br`/`bg-linear-to-r`, the v4 rename of `bg-gradient-*`), no `h-(--…)` shorthand.
- `sidebars-3-base/sidebar.tsx`: **1×** `h-(--…)` v4 shorthand, no `bg-linear-*`.
- The theme item ships an `@theme` block (v4-only).

On Tailwind 3.4 (`@tailwind base/components/utilities` + `tailwind.config.js`) the `@theme` block is ignored and the other two class forms produce no style. Rendering either block untouched yields a silent, unstyled result — not a valid design evaluation.

### 3. The 102 CSS variables duplicate the status-token system

Delivered via `registryDependencies` → `https://www.paneloui.com/r/panelo-theme.json` (`registry:theme`):

- `theme`: 36 aliases → `theme.light`: 36 values + `theme.dark`: 30 values = **102 variables**.
- Values are **oklch**; this project's tokens are **HSL triplets** (`--primary: 225 75% 48%`).
- Names are bare and generic: `success`, `success-solid`, `success-foreground`, `warning`, `info`, `tone-violet-bg|border|fg|solid`, `tone-green-*`, `tone-blue-*`, `tone-cyan-*`, `tone-orange-*`, `tone-yellow-*`, … These parallel the existing `--bd-status-*` / `--bd-status-danger-*` set and would shadow or be shadowed by future names. Nothing here consumes `bg-success` or `bg-tone-blue-solid`.

### 4. Other dependency changes

- `lucide-react@^1.73.0` is requested; the project has `lucide-react@^0.577.0`. **1.73.0 exists** (latest is 1.88.0), so the install would be a major bump of the icon library — a repo-wide effect, not a block-local one.
- `@keyline-icons/react@^2.9.0` is a new icon system, while the project standard is `@hugeicons` (and `IconPlaceholder`/`SidebarToggleIcon` already exist locally).
- `clsx@^2.1.1` and `tailwind-merge@^3.6.0` are already present in compatible ranges — no-ops.
- Both block `sidebar.tsx` files start with `"use client"`, a Next.js directive in a Vite app.

### 5. It is a template, not a primitive

`blocks/sidebars/two/sidebar.tsx` (17.6 KB) and `blocks/sidebars/one/sidebar.tsx` (28.3 KB) are complete sidebar implementations with their own `data.ts` mock nav (workspaces, spaces, filters, `"/"` search-and-fold tree). They do not wire into `DesktopSidebar`/`MobileSidebar`/`AppShell`/`navData`, tenant context, or `useLayoutMode`. Adopting them is a navigation rewrite, not a component addition.

## Not Affected

- Pre-existing worktree changes were preserved and untouched: `AppShell.tsx`, `useInvoiceEditableState.ts`, `designLabPreviews.ts`, `InvoiceFormPage.tsx` (modified); `.perch/mcp.json.bak`, `.sidebar-lab-harness/`, `docs/reports/bolu-conversation-quality/`, `src/components/design-lab/sidebar-lab/`, `src/pages/SidebarLabExperiment.tsx` (untracked).
- No `audit:load`/`typecheck` was run: no application code changed.

## Recommendation

The blocks are safe to trial because they are additive and isolated under `src/components/panelo-ui/` — but only as a **primitive evaluation**, ported first (v4 classes → v3, tokens mapped onto `--bd-*`, `"use client"` removed, icons → hugeicons, `lucide-react` left at its current major). Rendering them raw measures nothing.

If the goal is the BOUXRE Sidebar Design Lab already in progress (`sidebar-lab`, `SidebarLabExperiment`), keep the existing independently implemented prototype, which already reads `--bd-*` tokens and `useLayoutMode`, and use these blocks purely as a visual reference. Installing them into `src/components/panelo-ui/` remains reversible with `rm -rf src/components/panelo-ui` plus reverting the `index.css` and `package.json` edits.
