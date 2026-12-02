import { describe, expect, it } from 'vitest'
import { usageLevel, usageRatio } from './usage'

describe('usageRatio', () => {
  it('computes used / total', () => {
    expect(usageRatio(240, 254)).toBeCloseTo(0.9449, 4)
  })
  it('adds carved to used', () => {
    expect(usageRatio(10, 100, 20)).toBeCloseTo(0.3, 10)
  })
  it('is 0 when total is not positive', () => {
    expect(usageRatio(5, 0)).toBe(0)
    expect(usageRatio(5, -3)).toBe(0)
  })
  it('clamps to [0, 1]', () => {
    expect(usageRatio(300, 254)).toBe(1)
    expect(usageRatio(-5, 10)).toBe(0)
  })
  it('is 0 for non-finite input', () => {
    expect(usageRatio(NaN, 10)).toBe(0)
    expect(usageRatio(1, Infinity)).toBe(0)
    expect(usageRatio(1, 10, NaN)).toBe(0)
  })
})

describe('usageLevel', () => {
  it('uses 80 % / 90 % thresholds', () => {
    expect(usageLevel(0.79)).toBe('ok')
    expect(usageLevel(0.8)).toBe('warning')
    expect(usageLevel(0.89)).toBe('warning')
    expect(usageLevel(0.9)).toBe('danger')
  })
})
