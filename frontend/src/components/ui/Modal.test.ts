import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import Modal from './Modal.vue'

enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
})

function mountModal() {
  return mount(Modal, {
    props: { open: true, title: 'Title' },
    slots: { default: '<p>body</p>', footer: '<button>Save</button>' },
    attachTo: document.body,
    global: { mocks: { $t: (k: string) => k } },
  })
}

describe('Modal mobile primitives', () => {
  it('panel is a bounded flex column', () => {
    mountModal()
    const panel = document.body.querySelector('[role="dialog"] [tabindex="-1"]')!
    expect(panel.className).toContain('flex-col')
    expect(panel.className).toContain('max-h-[calc(100dvh-2rem)]')
    expect(panel.className).toContain('max-md:max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)]')
  })

  it('body scrolls while header and footer stay pinned', () => {
    mountModal()
    const body = document.body.querySelector('[data-testid="modal-body"]')!
    expect(body.classList).toContain('overflow-y-auto')
    expect(body.classList).toContain('min-h-0')
    expect(document.body.querySelector('header')!.classList).toContain('shrink-0')
    const footer = document.body.querySelector('footer')!
    expect(footer.classList).toContain('shrink-0')
    expect(footer.classList).toContain('max-md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]')
  })

  it('close button is a 44px target on mobile', () => {
    mountModal()
    const close = document.body.querySelector('header button')!
    expect(close.classList).toContain('max-md:min-h-11')
    expect(close.classList).toContain('max-md:min-w-11')
  })
})
