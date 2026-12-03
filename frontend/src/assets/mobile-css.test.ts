import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(resolve(__dirname, 'tailwind.css'), 'utf8')
const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8')

function mobileBlock(): string {
  const start = css.indexOf('@media (max-width: 767.98px)')
  expect(start).toBeGreaterThan(-1)
  return css.slice(start)
}

describe('mobile css primitives', () => {
  it('forces 16px controls on mobile', () => {
    expect(mobileBlock()).toMatch(/font-size:\s*16px/)
  })
  it('gives segmented items a 44px min height on mobile', () => {
    expect(mobileBlock()).toMatch(/\.nf-segmented-item\s*\{[^}]*min-height:\s*2\.75rem/)
  })
  it('viewport covers the notch', () => {
    expect(html).toContain('viewport-fit=cover')
  })
})
