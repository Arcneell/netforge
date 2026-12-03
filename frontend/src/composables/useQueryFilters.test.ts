import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useQueryFilters } from './useQueryFilters'

async function setup(initial: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  })
  await router.push(initial)
  await router.isReady()
  let api!: ReturnType<typeof useQueryFilters<'status' | 'q'>>
  const Host = defineComponent({
    setup() {
      api = useQueryFilters(['status', 'q'] as const)
      return () => h('div')
    },
  })
  mount(Host, { global: { plugins: [router] } })
  return { router, api }
}

describe('useQueryFilters', () => {
  it('reads filters and page from the route, page defaulting to 1', async () => {
    const { api } = await setup('/ips?status=assigned&page=3')
    expect(api.filters.status.value).toBe('assigned')
    expect(api.filters.q.value).toBeNull()
    expect(api.page.value).toBe(3)
    const fresh = await setup('/ips')
    expect(fresh.api.page.value).toBe(1)
  })

  it('replaces the query keeping other params (ip) and resets the page', async () => {
    const { router, api } = await setup('/ips?ip=7&page=3&q=pc')
    api.filters.status.value = 'dhcp'
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ ip: '7', q: 'pc', status: 'dhcp' })
    expect(api.page.value).toBe(1)
  })

  it('drops the key when set to null or empty', async () => {
    const { router, api } = await setup('/ips?ip=7&status=dhcp')
    api.filters.status.value = null
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ ip: '7' })
  })

  it('writes the page, omitting it for page 1', async () => {
    const { router, api } = await setup('/ips?ip=7')
    api.page.value = 2
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ ip: '7', page: '2' })
    api.page.value = 1
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ ip: '7' })
  })

  it('follows browser back to the previous filter', async () => {
    const { router, api } = await setup('/ips?status=assigned')
    await router.push('/ips?status=dhcp')
    expect(api.filters.status.value).toBe('dhcp')
    router.back()
    await flushPromises()
    expect(api.filters.status.value).toBe('assigned')
  })
})

describe('useQueryFilters batch writes', () => {
  it('keeps both filters written in the same tick', async () => {
    const { router, api } = await setup('/ips?ip=7')
    api.filters.status.value = 'dhcp'
    api.filters.q.value = 'pc'
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ ip: '7', status: 'dhcp', q: 'pc' })
  })

  it('setFilters does one replace, drops page, keeps other params', async () => {
    const { router, api } = await setup('/ips?ip=7&page=3&q=pc')
    const spy = vi.spyOn(router, 'replace')
    api.setFilters({ status: 'dhcp', q: null })
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.query).toEqual({ ip: '7', status: 'dhcp' })
  })

  it('ignores undeclared keys in setFilters', async () => {
    const { router, api } = await setup('/ips?ip=7')
    api.setFilters({ nope: 'x', status: 'a' } as never)
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ ip: '7', status: 'a' })
  })
})
