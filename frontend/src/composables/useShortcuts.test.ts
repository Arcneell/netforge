import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useGlobalShortcuts } from './useShortcuts'

enableAutoUnmount(afterEach)

async function setup() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  })
  await router.push('/start')
  await router.isReady()
  mount(
    defineComponent({
      setup() {
        useGlobalShortcuts({ onSearch: () => {}, onHelp: () => {} })
        return () => h('div')
      },
    }),
    { global: { plugins: [router] } },
  )
  return router
}

const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key }))

describe('useGlobalShortcuts', () => {
  it('g l goes to /sites', async () => {
    const router = await setup()
    press('g')
    press('l')
    await new Promise((r) => setTimeout(r, 0))
    expect(router.currentRoute.value.path).toBe('/sites')
  })

  it('g p goes to /ips', async () => {
    const router = await setup()
    press('g')
    press('p')
    await new Promise((r) => setTimeout(r, 0))
    expect(router.currentRoute.value.path).toBe('/ips')
  })
})
