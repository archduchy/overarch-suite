import { describe, expect, test } from 'bun:test'

import { tv } from 'tailwind-variants'

import { buttonTheme, inputTheme } from '@open-pencil/theme'

import iconButtonTheme from '@/theme/button/icon-button'
import documentEntryTheme from '@/theme/home/document-entry'
import numberFieldTheme from '@/theme/input/number-field'
import switchTheme from '@/theme/toggle/switch'
import checkboxTheme from '@/theme/toggle/tick-box'
import formulaFieldTheme from '@/theme/variables/formula-field'

import { chromeStyle } from '#tests/helpers/styles/cascade'

const CHECKED = '[data-state="checked"]'
/** The keyboard focus is on the text inside the field, which draws no ring itself. */
const TYPING = [':focus-within', 'has input']

describe('keyboard focus in chrome', () => {
  test('is drawn clear of a ticked checkbox and a switch that is on', async () => {
    for (const classes of [tv(checkboxTheme)().root(), tv(switchTheme)().root()]) {
      const style = await chromeStyle(classes, [CHECKED, ':focus-visible'])
      expect(style.outline).toStartWith('2px solid')
      expect(Number.parseFloat(style['outline-offset'] ?? '')).toBeGreaterThan(0)
    }
  })

  test('rings a number field and a formula whose text has it', async () => {
    for (const classes of [
      tv(numberFieldTheme)().root(),
      tv(inputTheme)({ size: 'sm', class: tv(formulaFieldTheme)().root() })
    ]) {
      expect((await chromeStyle(classes)).outline).toBeUndefined()
      expect((await chromeStyle(classes, TYPING)).outline).toStartWith('2px solid')
    }
  })
})

describe('a formula in chrome', () => {
  const field = (state: 'idle' | 'invalid') =>
    tv(inputTheme)({ size: 'sm', state, class: tv(formulaFieldTheme)().root() })

  test('grows with its lines, from the height of a field', async () => {
    const style = await chromeStyle(field('idle'))
    expect(style.height).toBe('auto')
    expect(style['min-height']).toBe((await chromeStyle(tv(inputTheme)({ size: 'sm' }))).height)
  })

  test('with a mistake keeps its red edge, also while it is edited', async () => {
    for (const states of [[], TYPING]) {
      const style = await chromeStyle(field('invalid'), ['[data-invalid]', ...states])
      expect(style['--chrome-control-shadow']).toContain('var(--color-error)')
      // The edge is the field's shadow, which a ring of its own would push out.
      const shadow = states.length > 0 ? style['--tw-shadow'] : style['box-shadow']
      expect(shadow).toBe('var(--chrome-control-shadow)')
    }
  })
})

describe('a button in chrome that cannot be used', () => {
  test('stays as it is under the pointer', async () => {
    const button = tv(buttonTheme)
    for (const color of ['neutral', 'primary', 'error'] as const)
      for (const variant of ['solid', 'outline', 'soft', 'subtle', 'ghost'] as const) {
        const classes = button({ color, variant }).base()
        const rest = await chromeStyle(classes, [':disabled'])
        const hovered = await chromeStyle(classes, [':disabled', ':hover'])
        const shown = ({ color: text, 'background-color': ground }: Record<string, string>) => ({
          text,
          ground
        })
        expect({ color, variant, ...shown(hovered) }).toEqual({ color, variant, ...shown(rest) })
      }
  })
})

describe('the menu button of a file on Home', () => {
  const classes = tv(iconButtonTheme)({
    size: 'xs',
    class: tv(documentEntryTheme)({ view: 'grid' }).menuTrigger()
  })

  test('has a solid ground over any picture, also under the pointer and while open', async () => {
    for (const state of [[], [':hover'], ['[aria-expanded="true"]']]) {
      const ground = (await chromeStyle(classes, state))['background-color']
      expect(ground).toContain('var(--chrome-menu-solid)')
      // Mixed into nothing, it would let the picture through.
      expect(ground).not.toContain('transparent')
    }
  })
})
