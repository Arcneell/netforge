import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sitesApi, subnetsApi, vlansApi } from '@/api'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { settle, stubMatchMedia } from '@/test/viewHarness'
import SubnetFormView from './SubnetFormView.vue'

vi.mock('@/api/endpoints/vrfs', () => ({
  vrfsApi: { list: vi.fn().mockResolvedValue([{ id: 3, name: 'Core' }]) },
}))

vi.mock('@/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api')>()),
  subnetsApi: { list: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn() },
  vlansApi: { list: vi.fn() },
  sitesApi: { list: vi.fn() },
}))

// The breadcrumb links to the `subnets` route, so the router needs it.
async function mountView(view: typeof SubnetFormView, options: { query: Record<string, string> }) {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().user = { role: 'admin' } as never
  const stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/subnets', name: 'subnets', component: stub },
      { path: '/:pathMatch(.*)*', component: stub },
    ],
  })
  await router.push({ path: '/subnets/new', query: options.query })
  await router.isReady()
  return { wrapper: mount(view, { global: { plugins: [pinia, i18n, router] } }) }
}

const empty = { items: [], total: 0, page: 1, page_size: 200 }

type SetupState = { $: { setupState: { form: Record<string, unknown> } } }
const formOf = (wrapper: { vm: unknown }) => (wrapper.vm as SetupState).$.setupState.form

beforeEach(() => {
  stubMatchMedia()
  vi.mocked(subnetsApi.list).mockResolvedValue({
    items: [{ id: 5, cidr: '10.10.0.0/16' }],
    total: 1,
    page: 1,
    page_size: 200,
  } as never)
  vi.mocked(sitesApi.list).mockResolvedValue({
    ...empty,
    items: [{ id: 2, code: 'LYO1', name: 'Lyon' }],
    total: 1,
  } as never)
  vi.mocked(vlansApi.list).mockResolvedValue(empty as never)
})
afterEach(() => vi.unstubAllGlobals())

describe('SubnetFormView prefill', () => {
  it('reads cidr, parent, site and vrf from the query', async () => {
    const { wrapper } = await mountView(SubnetFormView, {
      query: { cidr: '10.10.24.0/24', parent: '5', site: '2', vrf: '3' },
    })
    await settle()

    expect((wrapper.find('input[type="text"]').element as HTMLInputElement).value).toBe(
      '10.10.24.0/24',
    )
    const form = formOf(wrapper)
    expect(form.parent_subnet_id).toBe(5)
    expect(form.site_id).toBe(2)
    expect(form.vrf_id).toBe(3)
    expect(subnetsApi.list).toHaveBeenCalledWith(expect.objectContaining({ vrf_id: 3 }))
  })

  it('ignores invalid values', async () => {
    const { wrapper } = await mountView(SubnetFormView, {
      query: { cidr: 'nope', parent: '-1' },
    })
    await settle()

    expect((wrapper.find('input[type="text"]').element as HTMLInputElement).value).toBe('')
    const form = formOf(wrapper)
    expect(form.parent_subnet_id).toBeNull()
    expect(form.site_id).toBeNull()
  })
})
