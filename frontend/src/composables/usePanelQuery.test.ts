import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'
import { mount } from '@vue/test-utils'
import { usePanelQuery } from './usePanelQuery'

async function setup(url: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/subnets/:id', component: { render: () => h('div') } }],
  })
  await router.push(url)
  await router.isReady()
  let api!: ReturnType<typeof usePanelQuery>
  mount(
    defineComponent({
      setup() {
        api = usePanelQuery('ip')
        return () => h('div')
      },
    }),
    { global: { plugins: [router] } },
  )
  return { router, api }
}

describe('usePanelQuery', () => {
  it('parses a positive integer', async () => {
    const { api } = await setup('/subnets/3?site=2&ip=12')
    expect(api.id.value).toBe(12)
  })

  it.each(['abc', '-1', '0', '1.5'])('returns null for ip=%s', async (v) => {
    const { api } = await setup(`/subnets/3?ip=${v}`)
    expect(api.id.value).toBeNull()
  })

  it('returns null when absent', async () => {
    const { api } = await setup('/subnets/3')
    expect(api.id.value).toBeNull()
  })

  it('open pushes and keeps other params', async () => {
    const { api, router } = await setup('/subnets/3?site=2')
    const push = vi.spyOn(router, 'push')
    const replace = vi.spyOn(router, 'replace')
    await api.open(7)
    expect(router.currentRoute.value.query).toEqual({ site: '2', ip: '7' })
    expect(push).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()
    expect(api.id.value).toBe(7)
  })

  it('close replaces and keeps other params', async () => {
    const { api, router } = await setup('/subnets/3?site=2&ip=12')
    const push = vi.spyOn(router, 'push')
    const replace = vi.spyOn(router, 'replace')
    await api.close()
    expect(router.currentRoute.value.query).toEqual({ site: '2' })
    expect(replace).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
  })

  it('back after open returns to a URL without ip', async () => {
    const { api, router } = await setup('/subnets/3?site=2')
    await api.open(7)
    router.back()
    await new Promise((r) => setTimeout(r, 0))
    expect(router.currentRoute.value.query).toEqual({ site: '2' })
  })
})
