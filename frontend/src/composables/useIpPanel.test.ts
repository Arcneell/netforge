import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import { __resetIpPanelForTests, useIpPanel } from './useIpPanel'

enableAutoUnmount(afterEach)
afterEach(() => __resetIpPanelForTests())

async function setup(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:p(.*)*', component: { template: '<div />' } }],
  })
  await router.push(path)
  await router.isReady()
  let api!: ReturnType<typeof useIpPanel>
  mount(
    defineComponent({
      setup() {
        api = useIpPanel()
        return () => null
      },
    }),
    { global: { plugins: [router] } },
  )
  return { api, router }
}

describe('useIpPanel', () => {
  it('openCreate removes ip from the query and sets the request', async () => {
    const { api, router } = await setup('/x?ip=5&keep=1')
    await api.openCreate({ subnetId: 2, address: '10.0.0.9' })
    expect(router.currentRoute.value.query).toEqual({ keep: '1' })
    expect(api.createRequest.value).toEqual({ subnetId: 2, address: '10.0.0.9' })
    expect(api.ipId.value).toBeNull()
  })

  it('openIp clears the request and pushes ?ip=', async () => {
    const { api, router } = await setup('/x')
    await api.openCreate({ subnetId: null, address: null })
    await api.openIp(7)
    expect(api.createRequest.value).toBeNull()
    expect(router.currentRoute.value.query.ip).toBe('7')
    expect(api.ipId.value).toBe(7)
  })

  it('close clears both', async () => {
    const { api, router } = await setup('/x?ip=3')
    await api.close()
    expect(router.currentRoute.value.query.ip).toBeUndefined()
    expect(api.createRequest.value).toBeNull()
  })

  it('openIp keeps the request until ?ip= is set', async () => {
    const { api, router } = await setup('/x')
    await api.openCreate({ subnetId: null, address: null })
    let seenDuringPush: unknown = 'unset'
    router.beforeEach(() => {
      seenDuringPush = api.createRequest.value
    })
    await api.openIp(7)
    expect(seenDuringPush).not.toBeNull()
    expect(api.createRequest.value).toBeNull()
  })

  it('cancelCreate drops the request and leaves the URL alone', async () => {
    const { api, router } = await setup('/x?keep=1')
    await api.openCreate({ subnetId: null, address: null })
    api.cancelCreate()
    expect(api.createRequest.value).toBeNull()
    expect(router.currentRoute.value.query).toEqual({ keep: '1' })
  })

  it('notifyChanged bumps version', async () => {
    const { api } = await setup('/x')
    const v = api.version.value
    api.notifyChanged()
    expect(api.version.value).toBe(v + 1)
  })
})
