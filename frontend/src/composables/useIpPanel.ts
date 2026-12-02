import { readonly, ref, type ComputedRef, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { usePanelQuery } from '@/composables/usePanelQuery'

export interface IpCreateRequest {
  subnetId: number | null
  address: string | null
}

// Module-level: the panel is mounted once in AppShell, but any page can drive it.
const createRequest = ref<IpCreateRequest | null>(null)
const version = ref(0)

/** Test-only: reset the shared state between tests. */
export function __resetIpPanelForTests(): void {
  createRequest.value = null
  version.value = 0
}

export function useIpPanel(): {
  ipId: ComputedRef<number | null>
  createRequest: Readonly<Ref<IpCreateRequest | null>>
  version: Readonly<Ref<number>>
  openIp: (id: number) => Promise<void>
  openCreate: (req: IpCreateRequest) => Promise<void>
  close: () => Promise<void>
  cancelCreate: () => void
  notifyChanged: () => void
} {
  const route = useRoute()
  const router = useRouter()
  const panel = usePanelQuery('ip')

  async function openIp(id: number): Promise<void> {
    // Push first: clearing the request before ?ip= is set would close the sheet
    // for a frame, then reopen it in view mode.
    await panel.open(id)
    createRequest.value = null
  }

  async function openCreate(req: IpCreateRequest): Promise<void> {
    if (route.query.ip !== undefined) {
      const rest = { ...route.query }
      delete rest.ip
      await router.replace({ query: rest })
    }
    createRequest.value = req
  }

  async function close(): Promise<void> {
    createRequest.value = null
    await panel.close()
  }

  /** Drops the create request without touching the URL (the sheet has no history entry). */
  function cancelCreate(): void {
    createRequest.value = null
  }

  function notifyChanged(): void {
    version.value++
  }

  return {
    ipId: panel.id,
    createRequest: readonly(createRequest),
    version: readonly(version),
    openIp,
    openCreate,
    close,
    cancelCreate,
    notifyChanged,
  }
}
