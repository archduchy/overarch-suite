import 'fake-indexeddb/auto'
import { afterEach, describe, expect, spyOn, test } from 'bun:test'

import { toast } from '@/app/shell/ui'
import { startFilePath, STARTS, startPreviewPath } from '@/app/starts/list'
import { openStart, startOpener } from '@/app/starts/open'
import {
  createHomeTab,
  getActiveTabId,
  getTabsSnapshot,
  openNewFileTab,
  switchTab
} from '@/app/tabs'

import { settle, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'
import { until } from '#tests/helpers/collab/until'
import { serveShippedFiles } from '#tests/helpers/starts'

useAutomationHandlerGlobals()

const PUBLIC = `${import.meta.dir}/../../../public`
const savedFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = savedFetch
})

describe('the ready starts', () => {
  test('each have their file and preview in public, and nothing else is there', async () => {
    const shipped = [...new Bun.Glob('*').scanSync(`${PUBLIC}/starts`)].map((f) => `/starts/${f}`)
    const listed = STARTS.flatMap(({ id }) => [startFilePath(id), startPreviewPath(id)])
    expect(shipped.toSorted()).toEqual(listed.toSorted())
  })

  test('a start that cannot be read says so and leaves no empty tab', async () => {
    const picker = openNewFileTab()
    const tabs = getTabsSnapshot().length
    globalThis.fetch = Object.assign(async () => new Response(null, { status: 404 }), {
      preconnect: savedFetch.preconnect
    })
    const failed = spyOn(toast, 'error').mockImplementation(() => 0)
    const logged = spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await openStart(STARTS[2])).toBe(false)
    expect(failed.mock.calls).toEqual([['Could not open “Shop”: HTTP 404']])
    expect(getTabsSnapshot()).toHaveLength(tabs)
    expect(getActiveTabId()).toBe(picker.id)
    failed.mockRestore()
    logged.mockRestore()
  })

  test('a double click opens one, and another opens while the first still loads', async () => {
    const restore = serveShippedFiles()
    const home = createHomeTab()
    switchTab(home.id)
    const before = getTabsSnapshot().length
    const open = startOpener()
    let loading = 2
    const loaded = () => loading--
    const first = open(STARTS[2]).then(loaded)
    await open(STARTS[2])
    await until(() => getTabsSnapshot().length > before)
    expect(getTabsSnapshot()).toHaveLength(before + 1)

    // Back on the page with the cards, where nothing draws the first one.
    switchTab(home.id)
    const second = open(STARTS[3]).then(loaded)
    await until(() => getTabsSnapshot().length > before + 1)
    expect(getTabsSnapshot()).toHaveLength(before + 2)
    expect(loading).toBe(2)
    await settle(Promise.all([first, second]))
    restore()
  }, 30_000)
})
