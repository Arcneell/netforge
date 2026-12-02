import { describe, expect, it, vi, beforeEach } from 'vitest'

interface Cfg {
  url: string
  params?: { page?: number; page_size?: number }
}

// Mocked at the module boundary: the assertions are about how the client
// unwraps the paginated `/vrfs` response, not about HTTP.
const request = vi.fn((_config: Cfg): Promise<unknown> => Promise.resolve(undefined))
vi.mock('@/api/client', () => ({ request: (config: Cfg) => request(config) }))

const { vrfsApi } = await import('@/api/endpoints/vrfs')

const vrf = (id: number) => ({
  id,
  name: `vrf-${id}`,
  rd: null,
  description: null,
  created_at: '',
  updated_at: '',
})

describe('vrfsApi.list', () => {
  beforeEach(() => request.mockReset())

  it('returns the items array of a single-page response', async () => {
    request.mockResolvedValueOnce({
      items: [vrf(1), vrf(2)],
      total: 2,
      page: 1,
      page_size: 200,
    })
    const out = await vrfsApi.list()
    expect(Array.isArray(out)).toBe(true)
    expect(out.map((v) => v.id)).toEqual([1, 2])
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('follows pagination until every item is collected', async () => {
    const first = Array.from({ length: 200 }, (_, i) => vrf(i + 1))
    request
      .mockResolvedValueOnce({ items: first, total: 201, page: 1, page_size: 200 })
      .mockResolvedValueOnce({ items: [vrf(201)], total: 201, page: 2, page_size: 200 })
    const out = await vrfsApi.list()
    expect(out).toHaveLength(201)
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[1]?.[0].params?.page).toBe(2)
  })
})
