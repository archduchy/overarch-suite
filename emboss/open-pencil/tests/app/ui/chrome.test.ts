import { expect, test } from 'bun:test'

import { createSSRApp, defineComponent, h, Teleport } from 'vue'
import { renderToString, type SSRContext } from 'vue/server-renderer'

import { provideChrome, useChrome } from '@/components/ui/chrome/scope'

/** A list the page draws outside what opened it, as Reka's portals do. */
const List = defineComponent(() => {
  const chrome = useChrome()
  return () => h(Teleport, { to: '#lists' }, h('ul', chrome))
})
const Panel = defineComponent(() => () => h('aside', h(List)))
const Dialog = defineComponent((_props, { slots }) => {
  const chrome = provideChrome()
  return () => h('dialog', chrome, slots.default?.())
})

async function render(root: Parameters<typeof createSSRApp>[0]) {
  const context: SSRContext = {}
  const page = await renderToString(createSSRApp(root), context)
  return { page, lists: context.teleports?.['#lists'] ?? '' }
}

test('a list opened from a dialog carries the look scope out of it', async () => {
  const { page, lists } = await render(() => h(Dialog, () => h(Panel)))
  expect(page).toContain('<dialog data-chrome')
  expect(lists).toContain('<ul data-chrome')
})

test('a list opened from an editor panel stays out of the look scope', async () => {
  const { page, lists } = await render(() => h(Panel))
  expect(lists).toContain('<ul>')
  expect(page + lists).not.toContain('data-chrome')
})
