import { afterEach, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import FormPage from './FormPage.vue'

enableAutoUnmount(afterEach)

describe('FormPage', () => {
  it('lifts the sticky action bar above the mobile tab bar', () => {
    const router = createRouter({ history: createMemoryHistory(), routes: [] })
    const w = mount(FormPage, {
      props: { title: 'T', breadcrumb: [] },
      global: { plugins: [i18n, router] },
    })
    const bar = w.find('.sticky')
    expect(bar.classes()).toContain('max-md:bottom-(--nf-tabbar-h)')
  })
})
