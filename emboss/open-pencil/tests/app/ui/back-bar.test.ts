import { describe, expect, test } from 'bun:test'

import { defineComponent, h, nextTick, ref } from 'vue'

import { useMountedPage } from '#tests/helpers/components/mount'

// Loaded before there is a page, as the other tests here load it.
const { default: SimpleBackBar } = await import('@/components/simple/SimpleBackBar.vue')

const page = useMountedPage()
const EVERYTHING = '[data-test-id="simple-show-everything"]'

describe('the way back from a panel without a tab', () => {
  test('hands the keyboard to the panel it opens', async () => {
    const away = ref(true)
    /** The panel: the bar goes once it is pressed, as the properties panel has it. */
    const host = page.mount(
      defineComponent(() => () => [
        h('button', { 'data-test-id': 'simple-show-everything' }),
        away.value
          ? h(SimpleBackBar, {
              label: 'Code',
              titleId: 'title',
              onBack: () => {
                away.value = false
              }
            })
          : null
      ])
    )
    const back = host.querySelector<HTMLElement>('[data-test-id="simple-back"]')
    back?.focus()
    expect(document.activeElement).toBe(back)
    back?.click()
    await nextTick()
    await nextTick()
    expect(away.value).toBe(false)
    expect(document.activeElement).toBe(host.querySelector(EVERYTHING))
  })
})
