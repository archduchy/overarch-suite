import { describe, expect, test } from 'bun:test'

import type { MenuEntry } from '@open-pencil/vue/editor/menu-model'

import { setEditorMode } from '@/app/editor/simple'
import {
  shortContextMenu,
  shortMenuItems,
  SIMPLE_CONTEXT_IDS,
  SIMPLE_MENU_IDS,
  SHOW_EVERYTHING_COMMAND_ID,
  withShowEverything,
  withShowEverythingCommand
} from '@/app/editor/simple/menus'
import { appPreferences } from '@/app/settings/preferences/store'
import { APP_MENU_SCHEMA, type AppMenuEntry } from '@/app/shell/menu/schema'

const back: MenuEntry = { label: 'Show everything', testId: 'back' }
const idsOf = (items: readonly AppMenuEntry[]) =>
  items.flatMap((entry) => (entry.type === 'separator' ? [] : [entry.id]))
const topLevel = APP_MENU_SCHEMA.flatMap((group) => idsOf(group.items))

describe('the simple editor’s menus', () => {
  test('keep only entries the menus have', () => {
    expect([...SIMPLE_MENU_IDS].filter((id) => !topLevel.includes(id))).toEqual([])
  })

  test('are shorter than the full ones, and never lose undo, save or settings', () => {
    const short = APP_MENU_SCHEMA.flatMap((group) => idsOf(shortMenuItems(group.items)))
    expect(short.length).toBeLessThan(topLevel.length)
    for (const id of ['edit.undo', 'edit.redo', 'save', 'settings', 'open', 'export-selection']) {
      expect(short).toContain(id)
    }
  })

  test('offer to clip a layer to the one below, in the menu and on a right-click', () => {
    const object = APP_MENU_SCHEMA.find((group) => group.label === 'Object')?.items ?? []
    expect(idsOf(shortMenuItems(object))).toContain('selection.toggleClip')
    const clip: MenuEntry = { id: 'selection.toggleClip', label: 'Clip to layer below' }
    const flatten: MenuEntry = { id: 'selection.flatten', label: 'Flatten' }
    expect(shortContextMenu([clip, flatten], back)).toEqual([clip, { separator: true }, back])
  })

  test('keep a switch that is on, so it can be turned off', () => {
    const view = APP_MENU_SCHEMA.find((group) => group.label === 'View')?.items ?? []
    expect(idsOf(shortMenuItems(view))).not.toContain('view.toggleOutlines')
    expect(idsOf(shortMenuItems(view, (id) => id === 'view.toggleOutlines'))).toContain(
      'view.toggleOutlines'
    )
  })

  test('end with the way to everything, without doubled separators', () => {
    const entries: MenuEntry[] = [
      { separator: true },
      { label: 'Copy' },
      { separator: true },
      { separator: true }
    ]
    expect(withShowEverything(entries, back)).toEqual([
      { label: 'Copy' },
      { separator: true },
      back
    ])
  })

  test('a right-click keeps the common entries, and offers the rest', () => {
    const entries: MenuEntry[] = [
      { label: 'Copy', testId: 'context-copy' },
      { label: 'Paste to replace', testId: 'context-paste-to-replace' },
      { separator: true },
      { id: 'selection.delete', label: 'Delete' },
      { id: 'selection.flatten', label: 'Flatten' }
    ]
    expect(
      shortContextMenu(entries, back).map((entry) => ('label' in entry ? entry.label : '-'))
    ).toEqual(['Copy', '-', 'Delete', '-', 'Show everything'])
  })

  test('a right-click menu that loses nothing stays as it is', () => {
    const entries: MenuEntry[] = [{ label: 'Remove guide', testId: 'context-remove-guide' }]
    expect(shortContextMenu(entries, back)).toEqual(entries)
    expect(SIMPLE_CONTEXT_IDS.has('context-remove-guide')).toBe(true)
  })
})

describe('the search’s command to show everything', () => {
  const groups = [
    { id: 'file', items: [{ id: 'save', label: 'Save' }] },
    {
      id: 'view',
      items: [
        { id: 'simple-mode', label: 'Simple mode' },
        { id: 'toggle-ui', label: 'Toggle UI' }
      ]
    }
  ]

  test('follows the Simple mode switch and drops no command', () => {
    const listed = withShowEverythingCommand(groups, { label: 'Show everything' })
    expect(listed.map((group) => group.items.map((item) => item.id))).toEqual([
      ['save'],
      ['simple-mode', SHOW_EVERYTHING_COMMAND_ID, 'toggle-ui']
    ])
    expect(SHOW_EVERYTHING_COMMAND_ID).toBe('editor.show-everything')
  })

  test('only ever leads to the full editor', () => {
    const run = withShowEverythingCommand(groups, {
      label: 'Show everything',
      onSelect: () => setEditorMode('full')
    })[1].items[1].onSelect
    setEditorMode('simple')
    run?.()
    expect(appPreferences.value.editor.mode).toBe('full')
    run?.()
    expect(appPreferences.value.editor.mode).toBe('full')
  })
})
