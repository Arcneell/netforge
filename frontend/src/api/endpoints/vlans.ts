import { request } from '@/api/client'
import type {
  Page,
  PageParams,
  Vlan,
  VlanCreate,
  VlanDetail,
  VlanMatrix,
  VlanUpdate,
} from '@/api/types'

export const vlansApi = {
  list(params: PageParams = {}): Promise<Page<Vlan>> {
    return request<Page<Vlan>>({ method: 'GET', url: '/vlans', params })
  },
  matrix(): Promise<VlanMatrix> {
    return request<VlanMatrix>({ method: 'GET', url: '/vlans/matrix' })
  },
  get(id: number): Promise<Vlan> {
    return request<Vlan>({ method: 'GET', url: `/vlans/${id}` })
  },
  detail(id: number): Promise<VlanDetail> {
    return request<VlanDetail>({ method: 'GET', url: `/vlans/${id}/detail` })
  },
  create(data: VlanCreate): Promise<Vlan> {
    return request<Vlan>({ method: 'POST', url: '/vlans', data })
  },
  update(id: number, data: VlanUpdate): Promise<Vlan> {
    return request<Vlan>({ method: 'PUT', url: `/vlans/${id}`, data })
  },
  delete(id: number): Promise<void> {
    return request<void>({ method: 'DELETE', url: `/vlans/${id}` })
  },
}
