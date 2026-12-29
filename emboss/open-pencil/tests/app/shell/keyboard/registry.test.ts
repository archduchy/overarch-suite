import { afterEach, describe, expect, test } from 'bun:test'

import { createEditorStore } from '@/app/editor/session'
import { appShortcuts } from '@/app/shell/keyboard/registry'
import { createDocumentTab, createHomeTab, getTabsSnapshot, openNewFileTab } from '@/app/tabs'
import { removeTab } from '@/app/tabs/state'

const noop = () => undefined

function shortcuts() {
  return appShortcuts({
    store: createEditorStore(),
    actions: { toggleUI: noop, togglePlay: noop, toggleAI: noop, exportSelectionPNG: noop },
    openFileDialog: noop,
    closeActiveTab: noop,
    createTab: noop,
    openNewFileTab: noop,
    switchAdjacentTab: noop
  })
}

afterEach(() => {
  for (const tab of getTabsSnapshot()) removeTab(tab)
})

describe('app shortcuts', () => {
  // Held back while text is edited or a field has focus, Mod+S would reach the browser, which
  // offers to save the page; global keys run there and stop it (`useEditorKeyboard`).
  test('registers save and save as as global keys', () => {
    const registered = shortcuts()
    for (const id of ['save', 'save-as']) {
      expect(registered.find((shortcut) => shortcut.id === id)?.global).toBe(true)
    }
  })
  // Closing the last document shows Home with its search in focus.
  test('opens a document from the search of Home and a New tab, not from a document field', () => {
    const fromField = () =>
      shortcuts()
        .filter((shortcut) => shortcut.fromField?.())
        .map((shortcut) => shortcut.id)
    const opening = ['new-design', 'new-tab', 'open-file']

    createHomeTab()
    expect(fromField()).toEqual(opening)
    openNewFileTab()
    expect(fromField()).toEqual(opening)
    createDocumentTab('design')
    expect(fromField()).toEqual([])
  })
})
