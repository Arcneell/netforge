import type { Component } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { vi } from 'vitest'
import { i18n } from '@/i18n'
import { ApiError } from '@/api'
import { useUiStore } from '@/stores/ui'
import { useAuthStore } from '@/stores/auth'

/**
 * Shared mounting helpers for the view tests: a real Pinia + i18n + an
 * in-memory router, so the views run unmodified and only the endpoint
 * modules are mocked by each test file.
 */

/** jsdom has no `matchMedia`; the UI store reads it when it is created. */
export function stubMatchMedia() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: false,
      media: '',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  )
}

export async function mountView(
  view: Component,
  options: { query?: Record<string, string>; admin?: boolean } = {},
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  if (options.admin) useAuthStore().user = { role: 'admin' } as never
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  })
  await router.push({ path: '/', query: options.query })
  await router.isReady()
  const wrapper = mount(view, { global: { plugins: [pinia, i18n, router] } })
  return { wrapper, ui: useUiStore() }
}

/** A promise settled by hand, to control the order concurrent requests land in. */
export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export const serverError = () => new ApiError(500, 'INTERNAL', 'boom')

/** Let pending promise callbacks and the resulting re-render run. */
export async function settle() {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
}
