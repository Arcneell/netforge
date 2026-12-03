import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { settle, stubMatchMedia } from '@/test/viewHarness'
import VlanFormView from './VlanFormView.vue'

async function mountAt(from: string) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().user = { role: 'admin' } as never
  const stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/vlans', name: 'vlans', component: stub },
      { path: '/:pathMatch(.*)*', component: stub },
    ],
  })
  await router.push({ path: '/vlans/new', query: { from } })
  await router.isReady()
  const push = vi.spyOn(router, 'push').mockResolvedValue(undefined)
  const wrapper = mount(VlanFormView, { global: { plugins: [pinia, i18n, router] } })
  await settle()
  return { wrapper, push }
}

const cancel = async (wrapper: Awaited<ReturnType<typeof mountAt>>['wrapper']) => {
  const btn = wrapper.findAll('button').find((b) => b.text() === i18n.global.t('common.cancel'))!
  await btn.trigger('click')
}

beforeEach(() => stubMatchMedia())
afterEach(() => vi.unstubAllGlobals())

describe('VlanFormView ?from=', () => {
  it('returns to an in-app from path on cancel', async () => {
    const { wrapper, push } = await mountAt('/vlans/5')
    await cancel(wrapper)
    expect(push).toHaveBeenCalledWith('/vlans/5')
  })
  it('ignores an off-site from and falls back to the list', async () => {
    const { wrapper, push } = await mountAt('//evil.com')
    await cancel(wrapper)
    expect(push).toHaveBeenCalledWith({ name: 'vlans' })
  })
})
