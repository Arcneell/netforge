import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ApiError, ipsApi } from '@/api'
import type { TopologyNodeData } from '@/api'
import { i18n } from '@/i18n'
import TopologyInspector from './TopologyInspector.vue'
import { inspectorLayoutClass } from './inspectorLayout'

const openIp = vi.hoisted(() => vi.fn())
vi.mock('@/composables/useIpPanel', () => ({ useIpPanel: () => ({ openIp }) }))
const info = vi.hoisted(() => vi.fn())
const error = vi.hoisted(() => vi.fn())
vi.mock('@/composables/useToast', () => ({ useToast: () => ({ info, error }) }))

beforeEach(() => {
  openIp.mockReset()
  info.mockReset()
  error.mockReset()
})

const sw = {
  id: 'sw-1',
  label: 'core-01',
  kind: 'switch',
  entity_id: 1,
  parent: null,
} as unknown as TopologyNodeData

const mounted: VueWrapper[] = []

function mountInspector(node: TopologyNodeData | null = sw) {
  const wrapper = mount(TopologyInspector, {
    props: {
      node,
      edge: null,
      neighbours: [],
      locationLabel: null,
      sourceLabel: '',
      targetLabel: '',
      isAdmin: false,
    },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  mounted.push(wrapper)
  return wrapper
}

const press = (key: string) =>
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))

afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
})

describe('inspector layout', () => {
  it('floats over the graph', () => {
    expect(inspectorLayoutClass('graph')).toContain('absolute')
  })

  it('is a reserved side column next to the list, never overlaying the tables', () => {
    const cls = inspectorLayoutClass('list')
    expect(cls).not.toContain('absolute')
    expect(cls).toContain('shrink-0')
  })
})

describe('inspector accessibility', () => {
  it('closes on Escape', () => {
    const wrapper = mountInspector()
    press('Escape')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('ignores Escape when nothing is selected, and other keys', () => {
    const empty = mountInspector(null)
    press('Escape')
    expect(empty.emitted('close')).toBeUndefined()
    const selected = mountInspector()
    press('a')
    expect(selected.emitted('close')).toBeUndefined()
  })

  it('announces only the title, not the whole panel', () => {
    const wrapper = mountInspector()
    expect(wrapper.find('aside').attributes('aria-live')).toBeUndefined()
    expect(wrapper.find('[aria-live="polite"]').text()).toContain('core-01')
  })
})

describe('inspector management IP', () => {
  const swWithIp = { ...sw, management_ip: '10.0.0.1/32' } as unknown as TopologyNodeData

  it('opens the IP panel when a record exists (prefix stripped)', async () => {
    const list = vi
      .spyOn(ipsApi, 'list')
      .mockResolvedValue({ items: [{ id: 9 }], total: 1, page: 1, page_size: 1 } as never)
    const wrapper = mountInspector(swWithIp)
    await wrapper.get('button[data-test="management-ip"]').trigger('click')
    await flushPromises()
    expect(list).toHaveBeenCalledWith({ address: '10.0.0.1', page_size: 1 })
    expect(openIp).toHaveBeenCalledWith(9)
  })

  it('toasts when no record exists', async () => {
    vi.spyOn(ipsApi, 'list').mockResolvedValue({
      items: [],
      total: 0,
      page: 1,
      page_size: 1,
    } as never)
    const wrapper = mountInspector(swWithIp)
    await wrapper.get('button[data-test="management-ip"]').trigger('click')
    await flushPromises()
    expect(openIp).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledWith(expect.stringContaining('10.0.0.1'))
  })

  it('does not call the API for a non-IPv4 address and toasts "no record"', async () => {
    const list = vi.spyOn(ipsApi, 'list').mockClear()
    const wrapper = mountInspector({
      ...sw,
      management_ip: '2001:db8::1/128',
    } as unknown as TopologyNodeData)
    await wrapper.get('button[data-test="management-ip"]').trigger('click')
    await flushPromises()
    expect(list).not.toHaveBeenCalled()
    expect(info).toHaveBeenCalledWith(expect.stringContaining('2001:db8::1'))
    expect(error).not.toHaveBeenCalled()
  })

  it('treats a 422 as "no record" and other errors as an error toast', async () => {
    const list = vi
      .spyOn(ipsApi, 'list')
      .mockRejectedValueOnce(new ApiError(422, 'VALIDATION_ERROR', 'bad'))
    const wrapper = mountInspector(swWithIp)
    await wrapper.get('button[data-test="management-ip"]').trigger('click')
    await flushPromises()
    expect(info).toHaveBeenCalledWith(expect.stringContaining('10.0.0.1'))
    expect(error).not.toHaveBeenCalled()

    list.mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'boom'))
    await wrapper.get('button[data-test="management-ip"]').trigger('click')
    await flushPromises()
    expect(error).toHaveBeenCalledTimes(1)
  })
})
