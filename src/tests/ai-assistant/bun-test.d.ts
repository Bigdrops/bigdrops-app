// Minimal ambient types for bun:test. The project tsconfig targets node:test,
// but this transport test needs bun's module mock to stub @/supabase.
declare module 'bun:test' {
  export function describe(name: string, fn: () => void): void
  export function it(name: string, fn: () => void | Promise<void>): void
  export function beforeEach(fn: () => void | Promise<void>): void
  export function afterEach(fn: () => void | Promise<void>): void
  export function afterAll(fn: () => void | Promise<void>): void
  export const expect: any
  export const mock: {
    module(path: string, factory: () => Record<string, unknown>): void
  }
}
