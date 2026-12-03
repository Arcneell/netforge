import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import AddressSpaceBand from './AddressSpaceBand.vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const subnets = [
  { id: 1, cidr: '10.0.0.0/24', used: 10, usable: 254 },
  { id: 2, cidr: '10.0.128.0/24', used: 20, usable: 254 },
]

function mountBand() {
  const w = mount(AddressSpaceBand, {
    props: { subnets },
    global: { plugins: [i18n], stubs: { RouterLink: true } },
  })
  const track = w.find('[role="group"]')
  const el = track.element as HTMLElement
  el.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 1000, bottom: 56, width: 1000, height: 56, x: 0, y: 0 }) as DOMRect
  return { w, track }
}

function ptr(type: string, clientX: number, pointerType: string) {
  const evt = new MouseEvent(type, { clientX, bubbles: true })
  Object.defineProperty(evt, 'pointerType', { value: pointerType })
  Object.defineProperty(evt, 'pointerId', { value: 1 })
  return evt
}

describe('AddressSpaceBand pointer input', () => {
  it('touch pointerdown + pointermove select the cell under the pointer', async () => {
    const { w, track } = mountBand()
    track.element.dispatchEvent(ptr('pointerdown', 2, 'touch'))
    await w.vm.$nextTick()
    expect(w.text()).toContain('10.0.0.0 –')
    track.element.dispatchEvent(ptr('pointermove', 504, 'touch'))
    await w.vm.$nextTick()
    expect(w.text()).toContain('10.0.128.0/24')
    expect(w.text()).not.toContain('10.0.0.0/24')
  })

  it('touch pointermove without pointerdown does nothing', async () => {
    const { w, track } = mountBand()
    track.element.dispatchEvent(ptr('pointermove', 504, 'touch'))
    await w.vm.$nextTick()
    expect(w.text()).not.toContain('10.0.128.0/24')
  })

  it('pointerup keeps the readout on touch', async () => {
    const { w, track } = mountBand()
    track.element.dispatchEvent(ptr('pointerdown', 504, 'touch'))
    track.element.dispatchEvent(ptr('pointerup', 504, 'touch'))
    track.element.dispatchEvent(ptr('pointerleave', 504, 'touch'))
    await w.vm.$nextTick()
    expect(w.text()).toContain('10.0.128.0/24')
  })

  it('mouse hover follows the cursor and pointerleave clears it', async () => {
    const { w, track } = mountBand()
    track.element.dispatchEvent(ptr('pointermove', 504, 'mouse'))
    await w.vm.$nextTick()
    expect(w.text()).toContain('10.0.128.0/24')
    track.element.dispatchEvent(ptr('pointerleave', 504, 'mouse'))
    await w.vm.$nextTick()
    expect(w.text()).not.toContain('10.0.128.0/24')
  })

  it('track has touch-action pan-y', () => {
    const { track } = mountBand()
    expect(track.classes()).toContain('touch-pan-y')
  })

  it('keyboard arrows still move the cursor', async () => {
    const { w, track } = mountBand()
    await track.trigger('focus')
    await track.trigger('keydown', { key: 'End' })
    expect(w.text()).toContain('10.0.254.0 – 10.0.255.255')
  })
})
