import { request } from '@/api/client'
import type {
  Ip,
  IpContext,
  IpCreate,
  IpListItem,
  IpStatus,
  IpUpdate,
  Page,
  PageParams,
} from '@/api/types'

export interface IpFilters extends PageParams {
  subnet_id?: number
  status?: IpStatus
  q?: string
  site_id?: number
  vlan_id?: number
  address?: string
}

export const ipsApi = {
  list(filters: IpFilters = {}): Promise<Page<IpListItem>> {
    return request<Page<IpListItem>>({ method: 'GET', url: '/ips', params: filters })
  },
  get(id: number): Promise<Ip> {
    return request<Ip>({ method: 'GET', url: `/ips/${id}` })
  },
  context(id: number): Promise<IpContext> {
    return request<IpContext>({ method: 'GET', url: `/ips/${id}/context` })
  },
  create(data: IpCreate): Promise<Ip> {
    return request<Ip>({ method: 'POST', url: '/ips', data })
  },
  update(id: number, data: IpUpdate): Promise<Ip> {
    return request<Ip>({ method: 'PUT', url: `/ips/${id}`, data })
  },
  delete(id: number): Promise<void> {
    return request<void>({ method: 'DELETE', url: `/ips/${id}` })
  },
}
