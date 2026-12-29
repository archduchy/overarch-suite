import { describe, expect, test } from 'bun:test'

import type { Editor } from '@open-pencil/core'
import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'
import type { EditorCommandId } from '@open-pencil/vue/editor/commands'
import type { MenuEntry } from '@open-pencil/vue/editor/menu-model'

import {
  buildCanvasMenu,
  type CanvasMenuLabels,
  type CanvasMenuSources,
  type CanvasMenuState
} from '@/app/editor/canvas/menu/context'

const labels = new Proxy({} as CanvasMenuLabels, { get: (_, key) => String(key) })

const noop = () => undefined
/** Menu actions whose selection is `selected`. */
function actionsOn(selected: string[]): CanvasMenuSources['actions'] {
  return new Proxy({} as CanvasMenuSources['actions'], {
    get: (_, key) => (key === 'ids' ? () => selected : noop)
  })
}

/** An editor and actions whose selection is one layer of type `type`. */
function selecting(type: SceneNode['type']): Pick<CanvasMenuSources, 'editor' | 'actions'> {
  const graph = new SceneGraph()
  const layer = graph.createNode(type, graph.getPages()[0].id)
  return { editor: { graph } as Editor, actions: actionsOn([layer.id]) }
}

const sources: CanvasMenuSources = {
  ...selecting('RECTANGLE'),
  commandMenuItem: (id: EditorCommandId) => ({ id, label: id, action: noop }),
  layerEntries: [
    { id: 'selection.duplicate', label: 'duplicate' },
    { id: 'selection.delete', label: 'delete' },
    { separator: true },
    { id: 'selection.group', label: 'group' }
  ],
  layersUnder: [],
  labels
}

const state: CanvasMenuState = {
  commenting: false,
  guideSelected: false,
  hasSelection: true,
  canEditLayers: true,
  canVectorizeImage: false
}

/** What a menu shows, top to bottom: labels, `—` for a separator, `name>` for a submenu. */
function outline(entries: readonly MenuEntry[]): string[] {
  return entries.map((entry) => {
    if (entry.separator) return '—'
    return entry.sub ? `${entry.label}>` : entry.label
  })
}

describe('buildCanvasMenu', () => {
  test('a layer gets the clipboard, its commands, and Copy/Paste as', () => {
    expect(outline(buildCanvasMenu({ ...state, target: 'layer' }, sources))).toEqual([
      'copy',
      'cut',
      'pasteHere',
      'pasteToReplace',
      'pasteOverSelection',
      'pasteAsLayers',
      'duplicate',
      'delete',
      '—',
      'group',
      '—',
      'copyPasteAs>'
    ])
  })

  test('a layer of a version being viewed copies, and offers nothing that would change it', () => {
    const viewed = buildCanvasMenu(
      { ...state, target: 'layer', canEditLayers: false, canVectorizeImage: true },
      { ...sources, layerEntries: [] }
    )
    const enabled = viewed
      .flatMap((entry) => (entry.separator ? [] : (entry.sub ?? [entry])))
      .flatMap((entry) => (entry.separator || entry.disabled ? [] : [entry.label]))
    expect(enabled.every((label) => label.startsWith('copy'))).toBe(true)
    expect(enabled).toContain('copy')
    expect(enabled).toContain('copyAsText')
    expect(enabled).toContain('copyProperties')
  })

  test('Copy/Paste as offers Markdown only for a selection of specs', () => {
    const copyAs = (type: SceneNode['type']) =>
      buildCanvasMenu({ ...state, target: 'layer' }, { ...sources, ...selecting(type) })
        .flatMap((entry) => (!entry.separator && entry.sub ? outline(entry.sub) : []))
        .filter((label) => label.startsWith('copyAs'))
    expect(copyAs('RECTANGLE')).not.toContain('copyAsMarkdown')
    expect(copyAs('SPEC')).toContain('copyAsMarkdown')
  })

  test('without a selection the clipboard needs one and Copy/Paste as is left out', () => {
    const entries = buildCanvasMenu({ ...state, hasSelection: false, target: 'canvas' }, sources)
    expect(outline(entries).at(-1)).toBe('group')
    const disabled = entries.filter((entry) => !entry.separator && entry.disabled)
    expect(disabled.map((entry) => !entry.separator && entry.label)).toEqual([
      'copy',
      'cut',
      'pasteToReplace',
      'pasteOverSelection'
    ])
  })

  test('an image offers Convert to vector', () => {
    const entries = buildCanvasMenu({ ...state, canVectorizeImage: true, target: 'layer' }, sources)
    expect(outline(entries).slice(-4)).toEqual(['—', 'convertToVector', '—', 'copyPasteAs>'])
  })

  test('layers on top of one another are listed to pick one, outlined while pointed at', () => {
    const calls: string[] = []
    const actions = new Proxy({} as CanvasMenuSources['actions'], {
      get: (_, key) => {
        if (key === 'ids') return () => []
        return (...args: unknown[]) => calls.push([String(key), ...args].join(' '))
      }
    })
    const layer = (name: string, locked = false) => ({
      id: name,
      name,
      icon: { render: () => null },
      locked
    })
    const layersUnder = [layer('top'), layer('below', true)]
    const entry = buildCanvasMenu(
      { ...state, target: 'layer', canEditLayers: false },
      { ...sources, actions, layersUnder }
    ).find((item) => !item.separator && item.testId === 'context-select-layer')
    const rows = entry && !entry.separator ? (entry.sub ?? []) : []
    expect(outline(rows)).toEqual(['top', 'below'])
    expect(rows.map((row) => !row.separator && row.locked)).toEqual([false, true])
    const below = rows[1]
    if (below.separator) throw new Error('expected a layer')
    below.onHighlight?.(true)
    below.onHighlight?.(false)
    below.action?.()
    expect(calls).toEqual([
      'highlightLayer below true',
      'highlightLayer below false',
      'selectLayer below'
    ])

    const single = buildCanvasMenu(
      { ...state, target: 'layer' },
      { ...sources, layersUnder: [layer('only')] }
    )
    expect(outline(single)).not.toContain('selectLayer>')
  })

  test('a selected guide offers only its removal', () => {
    expect(outline(buildCanvasMenu({ ...state, guideSelected: true }, sources))).toEqual([
      'removeGuide'
    ])
  })

  // In Figma, the Comment tool's right-click opens a short menu.
  test('the Comment tool keeps its menu short', () => {
    const commenting = { ...state, commenting: true, guideSelected: true }
    expect(outline(buildCanvasMenu({ ...commenting, target: 'layer' }, sources))).toEqual([
      'selection.toggleVisibility',
      'selection.toggleLock',
      '—',
      'toggleUI',
      'hideComments'
    ])
    expect(outline(buildCanvasMenu({ ...commenting, target: 'canvas' }, sources))).toEqual([
      'toggleUI',
      'hideComments'
    ])
    expect(outline(buildCanvasMenu({ ...commenting, target: 'guide' }, sources))).toEqual([
      'removeGuide'
    ])
    // The layers panel has no target and keeps the full layer menu.
    expect(outline(buildCanvasMenu({ ...state, commenting: true }, sources))[0]).toBe('copy')
  })
})
