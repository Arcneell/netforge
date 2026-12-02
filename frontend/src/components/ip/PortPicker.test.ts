import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { i18n } from '@/i18n'
import { portsApi, switchesApi } from '@/api'
import type { PortOccupancy } from '@/api'
import { stubViewport } from '@/components/nav/mobileHarness'
import PortPicker from './PortPicker.vue'

enableAutoUnmount(afterEach)
beforeEach(() => {
  stubViewport(false)
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const occ = (over: Partial<PortOccupancy>): PortOccupancy => ({
  port_id: 1,
  number: 1,
  label: null,
  mode: 'access',
  admin_status: 'up',
  occupant: null,
  ...over,
})

function setup(props: Record<string, unknown> = {}) {
  vi.spyOn(switchesApi, 'list').mockResolvedValue({
    items: [{ id: 4, name: 'sw-a' }],
    total: 1,
    page: 1,
    page_size: 200,
  } as never)
  vi.spyOn(portsApi, 'portOccupancy').mockResolvedValue([
    occ({ port_id: 12, number: 12, occupant: { kind: 'device', id: 9, label: 'pc-it-047' } }),
    occ({ port_id: 13, number: 13 }),
    occ({ port_id: 3, number: 3 }),
  ])
  return mount(PortPicker, {
    attachTo: document.body,
    props: { modelValue: null, ipLabel: '10.10.21.47', initialSwitchId: 4, ...props },
    global: { plugins: [createPinia(), i18n] },
  })
}

const triggers = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="combobox"]'))
async function openPorts() {
  triggers()[1]!.click()
  await flushPromises()
}
const options = () => Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
const button = (name: string) =>
  Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === name)

describe('PortPicker', () => {
  it('lists free ports before occupied ones and names the occupant', async () => {
    setup()
    await flushPromises()
    await openPorts()
    const labels = options().map((o) => o.textContent?.trim())
    expect(labels).toEqual(['port 3', 'port 13', 'port 12 — occupied by pc-it-047'])
  })

  it('emits the port directly when it is free', async () => {
    const w = setup()
    await flushPromises()
    await openPorts()
    options()[0]!.click()
    await flushPromises()
    expect(w.emitted('update:modelValue')![0]).toEqual([3])
    expect(w.emitted('update:move')![0]).toEqual([false])
  })

  it('clears the port and move flag when the user changes the switch, not on prefill', async () => {
    vi.spyOn(switchesApi, 'list').mockResolvedValue({
      items: [
        { id: 4, name: 'sw-a' },
        { id: 5, name: 'sw-b' },
      ],
      total: 2,
      page: 1,
      page_size: 200,
    } as never)
    vi.spyOn(portsApi, 'portOccupancy').mockResolvedValue([occ({ port_id: 3, number: 3 })])
    const w = mount(PortPicker, {
      attachTo: document.body,
      props: { modelValue: 3, ipLabel: '10.10.21.47', initialSwitchId: 4 },
      global: { plugins: [createPinia(), i18n] },
    })
    await flushPromises()
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(w.emitted('update:move')).toBeUndefined()
    triggers()[0]!.click()
    await flushPromises()
    options()
      .find((o) => o.textContent?.trim() === 'sw-b')!
      .click()
    await flushPromises()
    expect(w.emitted('update:modelValue')![0]).toEqual([null])
    expect(w.emitted('update:move')![0]).toEqual([false])
  })

  it('asks for confirmation on an occupied port, then emits port + move', async () => {
    const w = setup()
    await flushPromises()
    await openPorts()
    options()[2]!.click()
    await flushPromises()
    expect(document.body.textContent).toContain('Unplug pc-it-047 and plug 10.10.21.47?')
    expect(w.emitted('update:modelValue')).toBeUndefined()
    button('Unplug and plug')!.click()
    await flushPromises()
    expect(w.emitted('update:modelValue')![0]).toEqual([12])
    expect(w.emitted('update:move')![0]).toEqual([true])
  })

  it('keeps the old value on cancel', async () => {
    const w = setup({ modelValue: 3 })
    await flushPromises()
    await openPorts()
    options()[2]!.click()
    await flushPromises()
    button('Cancel')!.click()
    await flushPromises()
    expect(w.emitted('update:modelValue')).toBeUndefined()
    expect(document.body.textContent).not.toContain('Unplug pc-it-047')
  })

  it('does not treat its own IP as an occupant', async () => {
    setup({ selfIpId: 7, modelValue: 13 })
    vi.mocked(portsApi.portOccupancy).mockResolvedValue([
      occ({ port_id: 13, number: 13, occupant: { kind: 'ip', id: 7, label: '10.10.21.47' } }),
    ])
    await flushPromises()
    await openPorts()
    expect(options().map((o) => o.textContent?.trim())).toEqual(['port 13'])
  })

  it('emits null from Unplug', async () => {
    const w = setup({ modelValue: 3 })
    await flushPromises()
    button('Unplug')!.click()
    await flushPromises()
    expect(w.emitted('update:modelValue')![0]).toEqual([null])
  })
})
