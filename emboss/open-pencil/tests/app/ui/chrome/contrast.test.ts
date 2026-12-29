import { describe, expect, test } from 'bun:test'

import { compositeOver, contrastRatio, parseColor } from '@open-pencil/scene-graph/color'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { repoPath } from '@open-pencil/test-support/paths'

import { accentBaseColor, deriveAccentPalette } from '@/app/shell/accent/palette'
import { ACCENT_PRESETS } from '@/app/shell/accent/schema'

const css = await Bun.file(repoPath('packages/theme/src/tokens.css')).text()

type Theme = 'dark' | 'light'
const SCOPE = ':is([data-chrome], .chrome-scope)'

/** The variables every rule with exactly this selector sets, in the order of the stylesheet. */
function rules(selector: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const [, head = '', body = ''] of css.matchAll(/^([^\s@}/*][^{}]*)\{([^{}]*)\}/gm)) {
    if (head.trim() !== selector) continue
    for (const [, name = '', value = ''] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g))
      values[name] = value.trim()
  }
  return values
}

/** Chrome's variables in a theme, with the blue that stands in for an accent nobody picked. */
function chrome(theme: Theme, accent: Record<string, string> = {}): Record<string, string> {
  const light = `html[data-theme='light']`
  const values = rules(':root')
  if (theme === 'light') Object.assign(values, rules(light))
  Object.assign(values, accent, rules(SCOPE))
  if (theme === 'light') Object.assign(values, rules(`${light} ${SCOPE}`))
  if (accent['--color-primary']) return values
  Object.assign(values, rules(`html[data-accent='default'] ${SCOPE}`))
  if (theme === 'light')
    Object.assign(values, rules(`html[data-accent='default'][data-theme='light'] ${SCOPE}`))
  return values
}

function read(values: Record<string, string>, name: string): Color {
  const value = values[name]
  if (!value) throw new Error(`No value for ${name}`)
  return parseColor(value)
}

test('no look depends on a browser knowing what it was asked', () => {
  // `not (unknown feature)` is false as well: Firefox lost Home's whole glass to it.
  expect(css).not.toMatch(/@media not \(/)
  expect(rules(`html[data-front='home']`)['--chrome-veil-blur']).toStartWith('blur(')
})

describe('text of the chrome around the editor', () => {
  for (const theme of ['dark', 'light'] as const) {
    const values = chrome(theme)
    const page = read(values, '--color-canvas')
    const panel = read(values, '--color-panel')
    const row = compositeOver(read(values, '--color-hover'), panel)
    const rowOnPage = compositeOver(read(values, '--color-hover'), page)
    const group = compositeOver(read(values, '--chrome-group'), panel)
    const field = compositeOver(read(values, '--chrome-control'), panel)

    test(`reads on every surface in ${theme}`, () => {
      for (const surface of [page, panel, row, rowOnPage, group, field])
        for (const text of [
          '--color-surface',
          '--chrome-ink-2',
          '--color-primary',
          '--color-muted'
        ])
          expect({
            text,
            surface,
            reads: contrastRatio(read(values, text), surface) >= 4.5
          }).toEqual({ text, surface, reads: true })
    })

    test(`a menu reads, also in the row under the pointer, in ${theme}`, () => {
      const menu = { ...values, ...rules(`html[data-theme='${theme}'] .chrome-scope`) }
      const solid = read(menu, '--chrome-menu-solid')
      const hovered = compositeOver(read(menu, '--chrome-menu-hover'), solid)
      for (const surface of [solid, hovered])
        for (const text of ['--chrome-menu-ink', '--color-muted'])
          expect(contrastRatio(read(menu, text), surface)).toBeGreaterThanOrEqual(4.5)
    })

    test(`states read on the panel and on their tint in ${theme}`, () => {
      for (const state of ['error', 'warning'])
        for (const surface of [panel, read(values, `--color-${state}-bg`)])
          expect(contrastRatio(read(values, `--color-${state}`), surface)).toBeGreaterThan(4.5)
      expect(contrastRatio(read(values, '--color-success'), panel)).toBeGreaterThan(4.5)
    })

    test(`links in a picked accent read in ${theme}`, () => {
      for (const preset of ACCENT_PRESETS) {
        const { tokens } = deriveAccentPalette(accentBaseColor({ kind: 'preset', preset }), theme)
        const primary = read(chrome(theme, tokens), '--color-primary')
        for (const surface of [page, panel, row, group])
          expect(contrastRatio(primary, surface)).toBeGreaterThanOrEqual(4.5)
      }
    })
  }

  for (const theme of ['dark', 'light'] as const)
    test(`the outline of what is chosen shows inside and outside it in ${theme}`, () => {
      const values = chrome(theme)
      const outline = parseColor(/#[\da-f]{6}/i.exec(values['--chrome-mark'] ?? '')?.[0] ?? '')
      const page = read(values, '--color-canvas')
      const panel = read(values, '--color-panel')
      const fill = read(values, '--chrome-fill')
      for (const surface of [
        read(values, '--chrome-segment'),
        page,
        compositeOver(read(values, '--chrome-glass'), page),
        compositeOver(fill, page),
        compositeOver(fill, panel),
        compositeOver(fill, compositeOver(read(values, '--chrome-group'), panel))
      ])
        expect(contrastRatio(outline, surface)).toBeGreaterThanOrEqual(3)
    })

  test('the pill of the light tabs has the outline too', () => {
    expect(chrome('light')['--chrome-lens-shadow']).toContain('var(--chrome-mark)')
  })

  test('white on the default blue is below 4.5:1 in dark alone, by choice', () => {
    const white = parseColor('#ffffff')
    expect(contrastRatio(white, read(chrome('dark'), '--color-accent'))).toBeCloseTo(3.94, 1)
    expect(contrastRatio(white, read(chrome('light'), '--color-accent'))).toBeGreaterThan(4.5)
    for (const theme of ['dark', 'light'] as const)
      expect(contrastRatio(white, read(chrome(theme), '--chrome-danger'))).toBeGreaterThan(4.5)
  })
})
