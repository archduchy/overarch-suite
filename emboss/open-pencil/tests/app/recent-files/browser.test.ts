import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { asDouble } from '@open-pencil/test-support/doubles'
import { fetchStub } from '@open-pencil/test-support/fetch'
import { repoPath } from '@open-pencil/test-support/paths'

import * as saveTargets from '@/app/document/io/save/targets'
import { serveFilesFrom } from '@/app/document/io/served'
import { getVersionStore, resetVersionStoreForTests } from '@/app/document/versions/store'
import { createMemoryVersionStore } from '@/app/document/versions/store/memory'
import {
  clearRecentFiles,
  forgetMissingRecentFiles,
  recentFiles,
  rememberPickedFile,
  rememberRecentFile
} from '@/app/recent-files'
import { loadBrowserFileThumbnail, readPickedFile } from '@/app/recent-files/browser'
import { matchingRecentFiles, openRecentDocument } from '@/app/recent-files/workspace'
import { appRuntimeConfig } from '@/app/runtime/config'
import { openBrowserFileFromURL, openDesignFile } from '@/app/shell/menu/files'
import { createTab, getActiveStore, getTabsSnapshot, removeTab } from '@/app/tabs/state'

import { settle, useAutomationHandlerGlobals } from '#tests/helpers/automation/handlers'

useAutomationHandlerGlobals()

const originalFetch = globalThis.fetch
const fixture = new Uint8Array(readFileSync(repoPath('tests/fixtures/gold-preview.fig')))

/** A file on disk as the browser hands it out: equal handles name one file, and it can go away. */
class DiskFile {
  exists = true
  permission: PermissionState = 'granted'
  asked = 0
  constructor(
    readonly name: string,
    readonly bytes: Uint8Array<ArrayBuffer> = fixture
  ) {}

  handle(): FileSystemFileHandle {
    const handle = {
      kind: 'file' as const,
      name: this.name,
      disk: this,
      isSameEntry: async (other: { disk?: DiskFile }) => other.disk === this,
      queryPermission: async () => this.permission,
      requestPermission: async () => {
        this.asked++
        return (this.permission = 'granted')
      },
      getFile: async () => {
        if (!this.exists) throw new DOMException('A file could not be found', 'NotFoundError')
        if (this.permission !== 'granted') throw new DOMException('Not allowed', 'NotAllowedError')
        return new File([this.bytes], this.name, { lastModified: 1 })
      }
    }
    return asDouble<FileSystemFileHandle>(handle)
  }
}

const listed = () => recentFiles.value.map(({ kind, name }) => `${kind} ${name}`)

function closeAllTabs() {
  for (const tab of getTabsSnapshot()) if (tab.kind === 'document') removeTab(tab)
}

let stopServing: (() => void) | undefined
beforeEach(() => {
  resetVersionStoreForTests(createMemoryVersionStore())
  appRuntimeConfig.recentFiles = true
})
afterEach(async () => {
  stopServing?.()
  stopServing = undefined
  globalThis.fetch = originalFetch
  appRuntimeConfig.recentFiles = false
  closeAllTabs()
  await clearRecentFiles()
  resetVersionStoreForTests()
})

/** Serves files on this computer as the MCP server does: 404 for one that is gone. */
function serve(files: Map<string, Uint8Array<ArrayBuffer>>) {
  stopServing = serveFilesFrom({ url: (path) => new URL(`http://files.test/${path}`), headers: {} })
  globalThis.fetch = fetchStub(async (input, init) => {
    const path = decodeURIComponent(new URL(String(input)).pathname.slice(1))
    const bytes = files.get(path)
    const headers = { 'x-openpencil-file-path': encodeURIComponent(path) }
    if (!bytes) {
      if (init?.method === 'HEAD') return new Response(null, { status: 404, headers })
      return Response.json({ error: `There is no file at "${path}"` }, { status: 400 })
    }
    return new Response(init?.method === 'HEAD' ? null : bytes, { headers })
  })
}

describe('files opened in a browser app', () => {
  test('are listed when picked or dropped, each once', async () => {
    const plan = new DiskFile('plan.fig')
    await settle(openDesignFile(await plan.handle().getFile(), plan.handle()))
    await settle(openDesignFile(new File([fixture], 'loose.fig')))
    expect(listed()).toEqual(['picked plan.fig'])

    await rememberPickedFile(new DiskFile('plan.fig').handle(), 'design')
    await rememberPickedFile(plan.handle(), 'design')
    expect(listed()).toEqual(['picked plan.fig', 'picked plan.fig'])
    expect(recentFiles.value[0].id).toBe(await getVersionStore().fileId(plan.handle()))
  })

  test('are listed under the file they are saved as', async () => {
    const copy = new DiskFile('copy.fig')
    spyOn(saveTargets, 'chooseBrowserFigSaveHandle').mockResolvedValue(
      asDouble<FileSystemFileHandle>({
        ...copy.handle(),
        createWritable: async () => new WritableStream()
      })
    )
    const { store } = createTab()
    expect(await store.saveFigFileAs()).toBe(true)
    expect(listed()).toEqual(['picked copy.fig'])
  })

  test('are not listed in a browser tab, which keeps no such list', async () => {
    appRuntimeConfig.recentFiles = false
    await rememberPickedFile(new DiskFile('plan.fig').handle(), 'design')
    expect(listed()).toEqual([])
  })

  test('are listed by their path when the server reads them, and a web address is not', async () => {
    serve(new Map([['C:/plan.fig', fixture]]))
    const url = new URL('http://files.test/C:/plan.fig')
    await settle(openBrowserFileFromURL(url, { path: 'C:/plan.fig' }))
    await settle(openBrowserFileFromURL(url))
    expect(listed()).toEqual(['local plan.fig'])
  })

  test('open again from the list, asking the person where the browser wants that', async () => {
    const plan = new DiskFile('plan.fig')
    await rememberPickedFile(plan.handle(), 'design')
    plan.permission = 'prompt'

    await settle(openRecentDocument(recentFiles.value[0]))
    expect(plan.asked).toBe(1)
    expect(getActiveStore().state.documentName).toBe('plan')

    closeAllTabs()
    serve(new Map([['C:/served.fig', fixture]]))
    rememberRecentFile('C:/served.fig', 'design')
    await settle(openRecentDocument(recentFiles.value[0]))
    expect(getActiveStore().state.documentName).toBe('served')
  })

  test('leave the list when they are gone, and stay when they cannot be looked up', async () => {
    const [kept, gone, locked] = ['kept.fig', 'gone.fig', 'locked.fig'].map((n) => new DiskFile(n))
    for (const file of [kept, gone, locked]) await rememberPickedFile(file.handle(), 'design')
    gone.exists = false
    locked.permission = 'prompt'
    serve(new Map([['C:/there.fig', fixture]]))
    rememberRecentFile('C:/there.fig', 'design')
    rememberRecentFile('C:/away.fig', 'design')

    await expect(readPickedFile(picked('gone.fig'))).rejects.toThrow('There is no file')
    await forgetMissingRecentFiles()
    expect(listed()).toEqual(['local there.fig', 'picked locked.fig', 'picked kept.fig'])

    globalThis.fetch = fetchStub(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(openRecentDocument(recentFiles.value[0])).rejects.toThrow()
    await forgetMissingRecentFiles()
    expect(listed()).toContain('local there.fig')
  })

  test('show the cover they carry, and are found by name', async () => {
    const plan = new DiskFile('plan.fig')
    await rememberPickedFile(plan.handle(), 'design')
    await rememberPickedFile(new DiskFile('notes.md').handle(), 'design')
    const cover = await loadBrowserFileThumbnail(picked('plan.fig'))
    expect(cover?.length).toBeGreaterThan(100)
    expect(await loadBrowserFileThumbnail(picked('notes.md'))).toBeNull()
    expect(matchingRecentFiles(recentFiles.value, 'pla').map(({ name }) => name)).toEqual([
      'plan.fig'
    ])
  })
})

function picked(name: string) {
  const found = recentFiles.value.find((file) => file.name === name)
  if (found?.kind !== 'picked') throw new Error(`${name} is not listed as a picked file`)
  return found
}
