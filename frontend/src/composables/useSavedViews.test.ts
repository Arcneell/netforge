import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { useSavedViews, viewStorageKey, type SavedView } from './useSavedViews'

const builtIns: SavedView[] = [
  { id: 'all', name: 'All', query: {}, builtIn: true },
  { id: 'watch', name: 'Watch', query: { state: 'full' }, builtIn: true },
]

beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  useAuthStore().user = { id: 7 } as never
})
afterEach(() => vi.restoreAllMocks())

describe('useSavedViews', () => {
  it('persists a saved view and a fresh instance lists it after built-ins', () => {
    const a = useSavedViews('prefixes', builtIns)
    const v = a.save('Paris', { site: '3' })
    expect(v?.id.startsWith('user:')).toBe(true)
    expect(JSON.parse(localStorage.getItem('netforge.views.7.prefixes')!)).toHaveLength(1)
    expect(viewStorageKey(7, 'prefixes')).toBe('netforge.views.7.prefixes')
    const b = useSavedViews('prefixes', builtIns)
    expect(b.views.value.map((x) => x.name)).toEqual(['All', 'Watch', 'Paris'])
    expect(b.views.value[2]).toMatchObject({ builtIn: false, query: { site: '3' } })
  })

  it('rejects blank names and replaces same name case-insensitively', () => {
    const a = useSavedViews('prefixes', builtIns)
    expect(a.save('  ', {})).toBeNull()
    const first = a.save('Paris', { site: '3' })!
    const second = a.save('paris', { site: '4' })!
    expect(second.id).toBe(first.id)
    expect(a.views.value.filter((v) => !v.builtIn)).toHaveLength(1)
    expect(a.views.value[2].query).toEqual({ site: '4' })
  })

  it('truncates names to 40 chars', () => {
    const a = useSavedViews('prefixes', builtIns)
    expect(a.save('x'.repeat(60), {})!.name).toHaveLength(40)
  })

  it('ignores removal of built-ins and removes user views', () => {
    const a = useSavedViews('prefixes', builtIns)
    a.remove('watch')
    expect(a.views.value).toHaveLength(2)
    const v = a.save('Paris', {})!
    a.remove(v.id)
    expect(a.views.value).toHaveLength(2)
    expect(useSavedViews('prefixes', builtIns).views.value).toHaveLength(2)
  })

  it('falls back to built-ins on invalid storage', () => {
    localStorage.setItem('netforge.views.7.prefixes', '{oops')
    expect(useSavedViews('prefixes', builtIns).views.value).toHaveLength(2)
    localStorage.setItem('netforge.views.7.prefixes', '{"a":1}')
    expect(useSavedViews('prefixes', builtIns).views.value).toHaveLength(2)
  })

  it('keeps views in memory when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const a = useSavedViews('prefixes', builtIns)
    const v = a.save('Paris', { site: '3' })
    expect(v).not.toBeNull()
    expect(a.views.value.map((x) => x.name)).toContain('Paris')
  })

  it('computes activeId ignoring empty values and key order', () => {
    const a = useSavedViews('prefixes', builtIns)
    const v = a.save('Mine', { site: '3', vlan: '2' })!
    expect(a.activeId({ vlan: '2', site: '3' })).toBe(v.id)
    expect(a.activeId({ site: '' })).toBe('all')
    expect(a.activeId({ site: '9' })).toBeNull()
  })

  it('uses anon when there is no user', () => {
    useAuthStore().user = null as never
    useSavedViews('prefixes', builtIns).save('A', {})
    expect(localStorage.getItem('netforge.views.anon.prefixes')).not.toBeNull()
  })
})
