import { describe, expect, it } from 'vitest'
import { safeReturnPath } from './returnPath'

describe('safeReturnPath', () => {
  it('keeps an in-app path', () => {
    expect(safeReturnPath('/vlans/5')).toBe('/vlans/5')
    expect(safeReturnPath('/subnets?x=1')).toBe('/subnets?x=1')
  })
  it.each(['//evil.com', '/\\evil.com', 'https://x', '', undefined, null, ['/a']])(
    'rejects %j',
    (raw) => {
      expect(safeReturnPath(raw)).toBeNull()
    },
  )
})
