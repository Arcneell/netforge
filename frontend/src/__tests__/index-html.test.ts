import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The production CSP is `script-src 'self'`, which blocks inline scripts.
// An inline <script> in index.html would silently never run in production
// (the theme-init script did exactly that), so guard against re-adding one.
// Vitest runs from frontend/, where index.html lives.
const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8')

describe('index.html', () => {
  it('contains no inline <script> element', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)]
    expect(scripts.length).toBeGreaterThan(0)
    const inline = scripts.filter(([, attrs]) => !/\bsrc\s*=/i.test(attrs))
    expect(inline.map(([tag]) => tag)).toEqual([])
  })

  it('loads the theme init script before the app module', () => {
    const theme = html.indexOf('src="/theme-init.js"')
    const main = html.indexOf('src="/src/main.ts"')
    expect(theme).toBeGreaterThan(-1)
    expect(theme).toBeLessThan(main)
  })
})
