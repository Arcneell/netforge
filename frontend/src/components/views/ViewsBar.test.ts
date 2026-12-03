import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { i18n, setLocale } from '@/i18n'
import type { SavedView } from '@/composables/useSavedViews'
import ViewsBar, { type FilterChip } from './ViewsBar.vue'

enableAutoUnmount(afterEach)
beforeAll(() => setLocale('en'))

const views: SavedView[] = [
  { id: 'all', name: 'All', query: {}, builtIn: true },
  { id: 'user:1', name: 'Paris', query: { site: '3' }, builtIn: false },
]
const chips: FilterChip[] = [
  {
    key: 'site',
    label: 'Site',
    value: null,
    valueLabel: null,
    options: [
      { value: '3', label: 'PAR-DC1' },
      { value: '4', label: 'LYS' },
    ],
  },
  { key: 'vlan', label: 'VLAN', value: null, valueLabel: null, options: [] },
]

function make(props: Record<string, unknown> = {}) {
  return mount(ViewsBar, {
    props: { views, activeId: 'all', chips, canSave: true, ...props },
    global: { plugins: [i18n] },
  })
}
const byText = (w: ReturnType<typeof make>, t: string) =>
  w.findAll('button').find((b) => b.text().trim() === t || b.text().startsWith(t))!

describe('ViewsBar', () => {
  it('marks the active view pressed and emits select', async () => {
    const w = make()
    expect(byText(w, 'All').attributes('aria-pressed')).toBe('true')
    expect(byText(w, 'Paris').attributes('aria-pressed')).toBe('false')
    await byText(w, 'Paris').trigger('click')
    expect(w.emitted('select')![0]).toEqual([views[1]])
  })

  it('renders count badges, including 0', () => {
    const w = make({ counts: { all: 4, 'user:1': 0 } })
    expect(byText(w, 'All').text()).toContain('4')
    expect(byText(w, 'Paris').text()).toContain('0')
    expect(byText(make(), 'All').text()).not.toMatch(/\d/)
  })

  it('emits update-filter from the select chip; skips chips without options', async () => {
    const w = make()
    const sel = w.find('select[aria-label="Site"]')
    expect(w.find('select[aria-label="VLAN"]').exists()).toBe(false)
    await sel.setValue('3')
    expect(w.emitted('update-filter')![0]).toEqual(['site', '3'])
  })

  it('chip selects use 16px text on mobile', () => {
    const cls = make().find('select[aria-label="Site"]').classes()
    expect(cls).toContain('text-base')
    expect(cls).toContain('md:text-sm')
  })

  it('shows an active chip and removes it', async () => {
    const w = make({ chips: [{ ...chips[0], value: '3', valueLabel: 'PAR-DC1' }] })
    expect(w.text()).toContain('Site : PAR-DC1')
    await w.find('button[aria-label="Remove filter Site"]').trigger('click')
    expect(w.emitted('update-filter')![0]).toEqual(['site', null])
  })

  it('saves a trimmed name and closes the form', async () => {
    const w = make()
    await byText(w, '+ Save view').trigger('click')
    await w.find('input').setValue('  Paris ')
    await byText(w, 'Save').trigger('click')
    expect(w.emitted('save')![0]).toEqual(['Paris'])
    expect(w.find('input').exists()).toBe(false)
  })

  it('saves on Enter, ignores blank, cancels on Escape', async () => {
    const w = make()
    await byText(w, '+ Save view').trigger('click')
    await w.find('input').setValue('   ')
    await w.find('input').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('save')).toBeUndefined()
    await w.find('input').trigger('keydown', { key: 'Escape' })
    expect(w.find('input').exists()).toBe(false)
    await byText(w, '+ Save view').trigger('click')
    await w.find('input').setValue('X')
    await w.find('input').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('save')![0]).toEqual(['X'])
  })

  it('hides save when canSave is false', () => {
    expect(byText(make({ canSave: false }), '+ Save view')).toBeUndefined()
  })

  it('shows delete only on the active user view', async () => {
    expect(make().find('button[aria-label="Delete view Paris"]').exists()).toBe(false)
    const w = make({ activeId: 'user:1' })
    await w.find('button[aria-label="Delete view Paris"]').trigger('click')
    expect(w.emitted('remove-view')![0]).toEqual(['user:1'])
  })
})
