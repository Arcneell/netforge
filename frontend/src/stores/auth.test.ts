import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ApiError, authApi } from '@/api'
import { useAuthStore } from './auth'

const KEY = 'netforge.postLoginPath'

describe('auth store — post-login path sanitisation (open-redirect defence)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    sessionStorage.clear()
  })

  function consume(raw: string): string | null {
    sessionStorage.setItem(KEY, raw)
    return useAuthStore().consumePostLoginPath()
  }

  it('accepts internal absolute paths', () => {
    expect(consume('/subnets')).toBe('/subnets')
    expect(consume('/subnets/12?tab=ips')).toBe('/subnets/12?tab=ips')
    // A colon AFTER the query separator is not a scheme — must be allowed.
    expect(consume('/search?q=a:b')).toBe('/search?q=a:b')
  })

  it('rejects protocol-relative and scheme-bearing URLs', () => {
    expect(consume('//evil.com')).toBeNull()
    expect(consume('https://evil.com')).toBeNull()
    expect(consume('javascript:alert(1)')).toBeNull()
    expect(consume('/path:with-colon')).toBeNull()
  })

  it('rejects backslash paths and control / newline chars (CRLF injection)', () => {
    expect(consume('/foo\\bar')).toBeNull()
    expect(consume('/foo\nSet-Cookie: x')).toBeNull()
    expect(consume('/foo\r\nbar')).toBeNull()
  })

  it('rejects non-path input and over-long values', () => {
    expect(consume('relative')).toBeNull()
    expect(consume('/' + 'a'.repeat(2001))).toBeNull()
  })

  it('consumes (clears) the stored value', () => {
    sessionStorage.setItem(KEY, '/subnets')
    useAuthStore().consumePostLoginPath()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })
})

describe('auth store — fetchMe status mapping', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  it('fetchMe 401 -> anonymous', async () => {
    vi.spyOn(authApi, 'me').mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'no'))
    const auth = useAuthStore()
    await auth.fetchMe()
    expect(auth.status).toBe('anonymous')
  })

  it('fetchMe 502 -> error status, not anonymous', async () => {
    vi.spyOn(authApi, 'me').mockRejectedValue(new ApiError(502, 'BAD_GATEWAY', 'down'))
    const auth = useAuthStore()
    await auth.fetchMe()
    expect(auth.status).toBe('error')
    expect(auth.isAuthenticated).toBe(false)
  })

  it('fetchMe network failure -> error status', async () => {
    vi.spyOn(authApi, 'me').mockRejectedValue(new ApiError(0, 'NETWORK_ERROR', 'down'))
    const auth = useAuthStore()
    await auth.fetchMe()
    expect(auth.status).toBe('error')
  })

  it('fetchMe success -> authenticated', async () => {
    vi.spyOn(authApi, 'me').mockResolvedValue({ id: 1, role: 'admin' } as never)
    const auth = useAuthStore()
    expect(auth.status).toBe('loading')
    await auth.fetchMe()
    expect(auth.status).toBe('authenticated')
  })
})
