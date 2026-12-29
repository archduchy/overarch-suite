import { expect, test } from 'bun:test'

import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

import '@open-pencil/test-support/vue/sfc'

import { chromeStyle } from '#tests/helpers/styles/cascade'

const { default: TokenFormulaField } = await import('@/components/variables/TokenFormulaField.vue')
const { formulaDialect } = await import('@/components/variables/formula-field/dialects/formula')

/** What the field gets in the Variables window, which is chrome. */
async function fieldStyle(invalid: boolean) {
  const drawn = await renderToString(
    createSSRApp(TokenFormulaField, {
      modelValue: '1 +',
      dialect: formulaDialect,
      id: 'value',
      label: 'Value',
      completions: [],
      resolve: () => undefined,
      invalid
    })
  )
  const [, classes = ''] = /^<div class="([^"]+)"/.exec(drawn) ?? []
  return chromeStyle(
    classes
      .replaceAll('&amp;', '&')
      .replaceAll('&gt;', '>')
      .replaceAll('&#39;', "'")
      .replaceAll('&quot;', '"')
  )
}

test('a formula in the Variables window grows with its lines', async () => {
  const style = await fieldStyle(false)
  expect(style.height).toBe('auto')
  expect(style['min-height']).toBe('calc(var(--spacing) * 7.75)')
})

test('a formula with a mistake has a red edge there', async () => {
  expect((await fieldStyle(false))['--chrome-control-shadow']).toBeUndefined()
  expect((await fieldStyle(true))['--chrome-control-shadow']).toContain('var(--color-error)')
})
