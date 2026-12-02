import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { ApiError, devicesApi, ipsApi, portsApi, subnetsApi, switchesApi } from '@/api'
import type { IpContext } from '@/api/types'
import { __resetIpPanelForTests, useIpPanel } from '@/composables/useIpPanel'
import { __resetBreakpointForTests } from '@/composables/useBreakpoint'
import { stubViewport } from '@/components/nav/mobileHarness'
import type { IpCreateRequest } from '@/composables/useIpPanel'
import IpEditForm from './IpEditForm.vue'

enableAutoUnmount(afterEach)
beforeEach(() => {
  stubViewport(false)
  Element.prototype.scrollIntoView = vi.fn()
  const page = (items: unknown[]) => ({ items, total: items.length, page: 1, page_size: 200 })
  vi.spyOn(devicesApi, 'list').mockResolvedValue(page([{ id: 3, name: 'srv-01' }]) as never)
  vi.spyOn(subnetsApi, 'list').mockResolvedValue(
    page([
      { id: 3, cidr: '10.10.21.0/24' },
      { id: 4, cidr: '10.10.22.0/24' },
    ]) as never,
  )
  vi.spyOn(switchesApi, 'list').mockResolvedValue(page([{ id: 4, name: 'sw-a' }]) as never)
  vi.spyOn(portsApi, 'portOccupancy').mockResolvedValue([
    {
      port_id: 12,
      number: 12,
      mode: 'access',
      admin_status: 'up',
      occupant: { kind: 'device', id: 9, label: 'pc-it-047' },
    },
    { port_id: 13, number: 13, mode: 'access', admin_status: 'up', occupant: null },
  ] as never)
})
afterEach(() => {
  __resetBreakpointForTests()
  __resetIpPanelForTests()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function makeCtx(): IpContext {
  return {
    ip: {
      id: 5,
      subnet_id: 1,
      address: '10.0.0.5',
      hostname: 'srv-app',
      mac: 'aa:bb:cc:dd:ee:ff',
      device_id: 3,
      status: 'assigned',
      description: 'App server',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-02-01T10:00:00Z',
    },
    ports: [{ port_id: 11, port_number: 2, switch_id: 4, switch_name: 'sw-a', via: 'ip' }],
  } as unknown as IpContext
}

async function mountForm(props: {
  mode: 'edit' | 'create'
  ctx?: IpContext
  request?: IpCreateRequest
}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const stub = { template: '<div />' }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: stub }],
  })
  await router.push('/x?ip=5')
  await router.isReady()
  const w = mount(IpEditForm, {
    attachTo: document.body,
    props,
    global: { plugins: [pinia, i18n, router] },
  })
  await flushPromises()
  return { w, router }
}

const input = (placeholder: string) =>
  document.body.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!
async function type(el: HTMLInputElement, value: string) {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
const button = (name: string) =>
  Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === name)
const vm = (w: Awaited<ReturnType<typeof mountForm>>['w']) =>
  w.vm as unknown as { canSave: boolean; submit: () => Promise<void> }
async function pickPort(label: string) {
  const triggers = document.body.querySelectorAll<HTMLElement>('[role="combobox"]')
  triggers[triggers.length - 1]!.click()
  await flushPromises()
  Array.from(document.body.querySelectorAll<HTMLElement>('[role="option"]'))
    .find((o) => o.textContent?.includes(label))!
    .click()
  await flushPromises()
}

describe('IpEditForm (edit)', () => {
  it('sends only the changed hostname', async () => {
    const update = vi.spyOn(ipsApi, 'update').mockResolvedValue({} as never)
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    await type(input('srv-app-01'), 'srv-new')
    await vm(w).submit()
    expect(update).toHaveBeenCalledWith(5, { hostname: 'srv-new' })
  })

  it('changing the status segmented changes the payload', async () => {
    const update = vi.spyOn(ipsApi, 'update').mockResolvedValue({} as never)
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    button('Reserved')!.click()
    await flushPromises()
    await vm(w).submit()
    expect(update).toHaveBeenCalledWith(5, { status: 'reserved' })
  })

  it('status buttons are at least 44px tall on mobile', async () => {
    await mountForm({ mode: 'edit', ctx: makeCtx() })
    const wrap = button('Reserved')!.closest('.nf-segmented')!.parentElement!
    expect(wrap.className).toContain('[&_.nf-segmented-item]:min-h-11')
  })

  it('normalises the MAC on blur and sends it', async () => {
    const update = vi.spyOn(ipsApi, 'update').mockResolvedValue({} as never)
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    const mac = input('aa:bb:cc:dd:ee:ff')
    await type(mac, 'AA-BB-CC-DD-EE-00')
    mac.dispatchEvent(new Event('blur'))
    await flushPromises()
    expect(mac.value).toBe('aa:bb:cc:dd:ee:00')
    await vm(w).submit()
    expect(update).toHaveBeenCalledWith(5, { mac: 'aa:bb:cc:dd:ee:00' })
  })

  it('an invalid MAC shows an error and blocks saving', async () => {
    const update = vi.spyOn(ipsApi, 'update').mockResolvedValue({} as never)
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    await type(input('aa:bb:cc:dd:ee:ff'), 'zz')
    expect(document.body.textContent).toContain('Enter a valid MAC address')
    expect(vm(w).canSave).toBe(false)
    await vm(w).submit()
    expect(update).not.toHaveBeenCalled()
  })

  it('picking an occupied port, confirming, sends port + move', async () => {
    const update = vi.spyOn(ipsApi, 'update').mockResolvedValue({} as never)
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    await pickPort('port 12')
    button('Unplug and plug')!.click()
    await flushPromises()
    await vm(w).submit()
    expect(update).toHaveBeenCalledWith(5, { connected_port_id: 12, move_port_occupant: true })
  })

  it('cancelling the move confirmation leaves the port unchanged', async () => {
    const update = vi.spyOn(ipsApi, 'update').mockResolvedValue({} as never)
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    await pickPort('port 12')
    button('Cancel')!.click()
    await flushPromises()
    await type(input('srv-app-01'), 'x')
    await vm(w).submit()
    expect(update).toHaveBeenCalledWith(5, { hostname: 'x' })
  })

  it('409 PORT_OCCUPIED on save shows the confirmation, confirm resends with move', async () => {
    const update = vi
      .spyOn(ipsApi, 'update')
      .mockRejectedValueOnce(
        new ApiError(409, 'PORT_OCCUPIED', 'busy', { occupant: { label: 'pc-it-047' } }),
      )
      .mockResolvedValueOnce({} as never)
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    await pickPort('port 13')
    await vm(w).submit()
    expect(document.body.textContent).toContain('Unplug pc-it-047 and plug 10.0.0.5?')
    button('Unplug and plug')!.click()
    await flushPromises()
    expect(update).toHaveBeenLastCalledWith(5, { connected_port_id: 13, move_port_occupant: true })
  })

  it('DUPLICATE_IP shows an inline error', async () => {
    vi.spyOn(ipsApi, 'update').mockRejectedValue(new ApiError(409, 'DUPLICATE_IP', 'dup'))
    const { w } = await mountForm({ mode: 'edit', ctx: makeCtx() })
    await type(input('srv-app-01'), 'x')
    await vm(w).submit()
    expect(document.body.textContent).toContain('This address is already recorded.')
  })
})

describe('IpEditForm (create)', () => {
  it('prefills the address with next-free when none is given', async () => {
    const nf = vi.spyOn(subnetsApi, 'nextFree').mockResolvedValue({ address: '10.10.21.47' })
    await mountForm({ mode: 'create', request: { subnetId: 3, address: null } })
    expect(nf).toHaveBeenCalledWith(3)
    expect(input('10.0.30.42').value).toBe('10.10.21.47')
    expect(document.body.textContent).toContain('10.10.21.0/24')
  })

  it('shows an inline message when the subnet is full', async () => {
    vi.spyOn(subnetsApi, 'nextFree').mockRejectedValue(new ApiError(409, 'SUBNET_FULL', 'full'))
    await mountForm({ mode: 'create', request: { subnetId: 3, address: null } })
    expect(document.body.textContent).toContain('No free address left')
  })

  it('create success opens the new IP and bumps the version', async () => {
    vi.spyOn(ipsApi, 'create').mockResolvedValue({ id: 77 } as never)
    const { w, router } = await mountForm({
      mode: 'create',
      request: { subnetId: 3, address: '10.10.21.50' },
    })
    await type(input('srv-app-01'), 'pc-1')
    const before = useIpPanel().version.value
    await vm(w).submit()
    await flushPromises()
    expect(ipsApi.create).toHaveBeenCalledWith(
      expect.objectContaining({ subnet_id: 3, address: '10.10.21.50', hostname: 'pc-1' }),
    )
    expect(useIpPanel().version.value).toBe(before + 1)
    expect(router.currentRoute.value.query.ip).toBe('77')
  })
})
