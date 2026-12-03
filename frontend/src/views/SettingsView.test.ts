import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { stubMatchMedia } from '@/test/viewHarness'
import { settle } from '@/test/viewHarness'
import SettingsView from './SettingsView.vue'

beforeEach(() => stubMatchMedia())
afterEach(() => vi.unstubAllGlobals())

async function mountAtQuery(query: Record<string, string>) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/sites', name: 'sites', component: { template: '<div />' } },
      { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
    ],
  })
  await router.push({ path: '/settings', query })
  await router.isReady()
  const replace = vi.spyOn(router, 'replace')
  mount(SettingsView, { global: { plugins: [pinia, i18n, router] } })
  await settle()
  return { router, replace }
}

describe('SettingsView legacy tabs', () => {
  it.each([
    ['sites', '3', 'site-3'],
    ['rooms', '7', 'room-7'],
  ])('redirects ?tab=%s to the Sites page', async (tab, id, key) => {
    const { replace } = await mountAtQuery({ tab, highlight: id })
    expect(replace).toHaveBeenCalledWith({ name: 'sites', query: { highlight: key } })
  })

  it('redirects without highlight', async () => {
    const { replace } = await mountAtQuery({ tab: 'sites' })
    expect(replace).toHaveBeenCalledWith({ name: 'sites', query: {} })
  })
})
