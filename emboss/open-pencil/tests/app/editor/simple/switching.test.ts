import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createApp, effectScope, type EffectScope } from 'vue'

import { NO_HOST_RESTRICTIONS } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { EDITOR_KEY } from '@open-pencil/vue'

import { propertiesTab } from '@/app/ai/chat/panel'
import { setActiveEditorStore } from '@/app/editor/active-store'
import { createEditorStore } from '@/app/editor/session/create'
import {
  isShownOnce,
  setEditorMode,
  showSectionOnce,
  showsSimple,
  toggleEditorMode,
  useShownSections,
  useSimpleSection,
  useVariableButton
} from '@/app/editor/simple'
import { appPreferences, updateToolbarLayout } from '@/app/settings/preferences/store'
import type { SectionName } from '@/components/ui/panel/sections'

let store: ReturnType<typeof createEditorStore>
let scope: EffectScope

beforeEach(() => {
  scope = effectScope()
  store = createEditorStore()
  setActiveEditorStore(store)
  setEditorMode('full')
})

afterEach(() => {
  scope.stop()
  setEditorMode('full')
  store.dispose()
})

/** A frame that has something in every part of the editor the simple panel leaves out. */
const EVERYTHING: Partial<SceneNode> = {
  layoutMode: 'HORIZONTAL',
  itemSpacing: 12,
  horizontalConstraint: 'MAX',
  effects: [
    {
      type: 'DROP_SHADOW',
      color: { r: 0, g: 0, b: 0, a: 0.4 },
      offset: { x: 0, y: 4 },
      radius: 8,
      spread: 0,
      visible: true
    }
  ],
  blendMode: 'MULTIPLY',
  independentCorners: true,
  topLeftRadius: 4,
  dashPattern: [4, 2],
  scrollDirection: 'VERTICAL',
  status: 'ready',
  exportSettings: [{ scale: 2, format: 'png' }]
}

function fillDocument(): string {
  const frame = store.createShape('FRAME', 0, 0, 200, 100)
  store.updateNodeWithUndo(frame, EVERYTHING, 'Everything')
  store.createShape('TEXT', 10, 10, 50, 20)
  store.createShape('ELLIPSE', 300, 0, 40, 40)
  store.select([frame])
  return frame
}

/** Everything of a document that switching must not touch. */
function snapshot() {
  const { graph, undo, state } = store
  return structuredClone({
    nodes: [...graph.nodes].map(([id, node]) => [id, JSON.stringify(node)]),
    collections: [...graph.variableCollections],
    undo: undo.stacks.undo.map(({ id, label }) => [id, label]),
    redo: undo.stacks.redo.map(({ id, label }) => [id, label]),
    unsaved: store.hasUnsavedChanges(),
    version: state.sceneVersion,
    selected: [...state.selectedIds],
    page: state.currentPageId,
    tool: state.activeTool,
    view: [state.panX, state.panY, state.zoom]
  })
}

/** The panel's own composables, as a component of the document would call them. */
function inPanel<T>(use: () => T): T {
  return createApp({})
    .provide(EDITOR_KEY, store)
    .runWithContext(() => scope.run(use) as T)
}

describe('switching between the simple and the full editor', () => {
  test('leaves the document, its history and its unsaved mark alone', () => {
    fillDocument()
    store.undoAction()
    store.redoAction()
    store.undoAction()
    const before = snapshot()
    expect(before.undo.length).toBeGreaterThan(0)
    expect(before.redo.length).toBeGreaterThan(0)
    for (const mode of ['simple', 'full', 'simple', 'full'] as const) {
      setEditorMode(mode)
      expect(appPreferences.value.editor.mode).toBe(mode)
      expect(snapshot()).toEqual(before)
    }
  })

  test('does not mark a document without edits unsaved', () => {
    expect(store.hasUnsavedChanges()).toBe(false)
    toggleEditorMode()
    toggleEditorMode()
    expect(store.hasUnsavedChanges()).toBe(false)
  })

  test('leaves the saved toolbar and every other preference alone', () => {
    updateToolbarLayout({ groups: [['SELECT', 'SCALE'], ['PEN']], hidden: ['HAND'] })
    const before = JSON.stringify(appPreferences.value)
    setEditorMode('simple')
    expect(JSON.stringify(appPreferences.value)).toBe(
      before.replace('"mode":"full"', '"mode":"simple"')
    )
    setEditorMode('full')
    expect(JSON.stringify(appPreferences.value)).toBe(before)
  })

  test('forbids no edit: a hidden property still changes, in one undo step', () => {
    const frame = fillDocument()
    setEditorMode('simple')
    const steps = store.undo.stacks.undo.length
    store.updateNodeWithUndo(frame, { itemSpacing: 40 }, 'Gap')
    expect(store.graph.getNode(frame)?.itemSpacing).toBe(40)
    expect(store.undo.stacks.undo.length).toBe(steps + 1)
    store.setTool('PEN')
    expect(store.state.activeTool).toBe('PEN')
  })

  test('the simple editor opens on the design controls', () => {
    propertiesTab.value = 'code'
    setEditorMode('simple')
    expect<string>(propertiesTab.value).toBe('design')
  })

  test('whiteboards and documents opened to look at stay as they are', () => {
    setEditorMode('simple')
    expect(showsSimple({ documentKind: 'design', hostRestrictions: NO_HOST_RESTRICTIONS })).toBe(
      true
    )
    expect(showsSimple({ documentKind: 'slides', hostRestrictions: NO_HOST_RESTRICTIONS })).toBe(
      true
    )
    expect(showsSimple({ documentKind: 'board', hostRestrictions: NO_HOST_RESTRICTIONS })).toBe(
      false
    )
    expect(
      showsSimple({
        documentKind: 'design',
        hostRestrictions: { ...NO_HOST_RESTRICTIONS, readOnly: true }
      })
    ).toBe(false)
  })
})

const OPTIONAL: SectionName[] = [
  'status',
  'behaviour',
  'constraints',
  'layout',
  'effects',
  'layout-guides',
  'frame-preset',
  'variables',
  'styles',
  'components',
  'statuses',
  'document'
]

const ALWAYS: SectionName[] = ['picture', 'position', 'appearance', 'fill', 'stroke', 'export']

describe('the sections of the design panel', () => {
  test('all show in the full editor, whatever is selected', () => {
    const shows = inPanel(useShownSections)
    expect(OPTIONAL.filter((name) => !shows(name))).toEqual([])
    store.select([store.createShape('RECTANGLE', 0, 0, 10, 10)])
    expect(OPTIONAL.filter((name) => !shows(name))).toEqual([])
  })

  test('show in the simple editor while the layer has something in them', () => {
    setEditorMode('simple')
    const shows = inPanel(useShownSections)
    store.select([store.createShape('RECTANGLE', 0, 0, 10, 10)])
    expect(OPTIONAL.filter((name) => shows(name))).toEqual([])
    expect(ALWAYS.filter((name) => !shows(name))).toEqual([])
    fillDocument()
    expect(OPTIONAL.filter((name) => shows(name))).toEqual([
      'status',
      'constraints',
      'layout',
      'effects'
    ])
  })

  test('stay until the selection changes once their last item is gone', () => {
    setEditorMode('simple')
    const shows = inPanel(useShownSections)
    const frame = fillDocument()
    expect(shows('effects')).toBe(true)
    store.updateNodeWithUndo(frame, { effects: [] }, 'Remove')
    expect(shows('effects')).toBe(true)
    store.clearSelection()
    store.select([frame])
    expect(shows('effects')).toBe(false)
  })
})

describe('showSectionOnce', () => {
  test('shows a hidden section in full until the selection changes', () => {
    setEditorMode('simple')
    const shows = inPanel(useShownSections)
    const stroke = inPanel(() => useSimpleSection('stroke'))
    const [first, second] = [0, 50].map((x) => store.createShape('RECTANGLE', x, 0, 10, 10))
    store.select([first])
    expect(shows('effects')).toBe(false)
    expect(stroke.extra('dashes', false)).toBe(false)
    showSectionOnce('effects')
    showSectionOnce('stroke')
    expect(shows('effects')).toBe(true)
    expect(stroke.extra('dashes', false)).toBe(true)
    store.select([second])
    expect(shows('effects')).toBe(false)
    expect(isShownOnce('stroke', store)).toBe(false)
    expect(stroke.extra('dashes', false)).toBe(false)
  })

  test('belongs to one document', () => {
    const other = createEditorStore()
    showSectionOnce('effects', store)
    expect(isShownOnce('effects', store)).toBe(true)
    expect(isShownOnce('effects', other)).toBe(false)
    other.dispose()
  })
})

describe('the button that links a variable', () => {
  test('is on every field of the full editor', () => {
    const shows = inPanel(useVariableButton)
    expect(shows('unbound')).toBe(true)
  })

  test('is in the simple editor on a linked field, until the selection changes', () => {
    setEditorMode('simple')
    const [free, linked, mixed] = Array.from({ length: 3 }, () => inPanel(useVariableButton))
    const [first, second] = [0, 50].map((x) => store.createShape('RECTANGLE', x, 0, 10, 10))
    store.select([first])
    expect(free('unbound')).toBe(false)
    expect(mixed('mixed')).toBe(true)
    expect(linked('bound')).toBe(true)
    expect(linked('unbound')).toBe(true)
    store.select([second])
    expect(linked('unbound')).toBe(false)
  })
})
