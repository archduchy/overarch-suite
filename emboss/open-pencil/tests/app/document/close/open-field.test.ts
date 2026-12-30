import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { h, nextTick } from 'vue'

import { SceneGraph } from '@open-pencil/scene-graph'
import { slideSettings } from '@open-pencil/scene-graph/slides'
import { expectDefined } from '@open-pencil/test-support/assert'
import { asDouble } from '@open-pencil/test-support/doubles'
import { useInlineRename } from '@open-pencil/vue/editor/inline-rename'

import { confirmAppExit, pageAsksBeforeLeaving } from '@/app/document/close/exit'
import { answerClosePrompt, closePrompt } from '@/app/document/close/prompt'
import { useDocumentCloseProtection } from '@/app/document/close/use'
import { createMemoryRecoveryStore } from '@/app/document/recovery/memory'
import { resetRecoveryStoreForTests } from '@/app/document/recovery/store'
import { provideEditorStore, provideTabEditorStore } from '@/app/editor/active-store'
import { createEditorStore, type EditorStore } from '@/app/editor/session'
import { leave } from '@/app/shell/handover/leave'
import type { OwnWindowLink, WindowAsk } from '@/app/shell/own-window/link'
import { startWindowMessages } from '@/app/shell/own-window/messages'
import {
  closeTab,
  createDocumentTab,
  createTab,
  getTabsSnapshot,
  removeTab,
  type Tab
} from '@/app/tabs/state'

import { later, settle } from '#tests/helpers/async'
import { useMountedPage } from '#tests/helpers/components/mount'

const page = useMountedPage()
const { default: SlideNotes } = await import('@/components/slides/SlideNotes.vue')
const { default: NumberField } = await import('@/components/inputs/NumberField.vue')
const { default: LayerTreeRenameRow } =
  await import('@/components/LayerTree/LayerTreeRenameRow.vue')
const { default: AnnotationForm } = await import('@/components/annotations/AnnotationForm.vue')
const { default: MeasurementForm } = await import('@/components/annotations/MeasurementForm.vue')
const { default: PageRenameRow } = await import('@/components/pages/PageRenameRow.vue')
const { PositionControlsRoot } = await import('@open-pencil/vue/primitives/PositionControls')

const closeDocuments = () => {
  for (const tab of getTabsSnapshot()) if (tab.kind === 'document') removeTab(tab)
}

/** What the page asked of the window it is in. */
let asked: WindowAsk['ask'][]
/** Tells the page what Emboss's window tells it: Alt+F4, the taskbar, and the X all say `close`. */
let tell: (told: unknown) => void

beforeEach(() => {
  closeDocuments()
  resetRecoveryStoreForTests(createMemoryRecoveryStore())
  asked = []
  const link: OwnWindowLink = {
    ask: ({ ask }) => asked.push(ask),
    listen: (callback) => {
      tell = callback
    }
  }
  Object.assign(window, { embossWindow: link })
  startWindowMessages()
  asked = []
})

afterEach(() => {
  answerClosePrompt('cancel')
  closeDocuments()
  resetRecoveryStoreForTests()
  Reflect.deleteProperty(window, 'embossWindow')
})

/** A document in a tab, saved to its file. */
async function saved(tab: Tab): Promise<Tab> {
  const { store } = tab
  await settle()
  const file = { kind: 'file', name: 'Beach.fig', getFile: async () => new File([], 'Beach.fig') }
  store.setDocumentSource('Beach.fig', 'fig', asDouble<FileSystemFileHandle>(file))
  store.state.autosaveEnabled = false
  await settle()
  store.markDocumentSaved()
  expect(store.hasUnsavedChanges()).toBe(false)
  return tab
}

/** The app around a panel: its document, and the question before it closes. */
const provided = (store: EditorStore) => () => {
  provideTabEditorStore(store)
  provideEditorStore(store)
  useDocumentCloseProtection()
}

function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  field.focus()
  field.value = text
  field.dispatchEvent(new Event('input', { bubbles: true }))
  expect(document.activeElement).toBe(field)
}

/** The speaker notes of a saved deck, which are written when their field is left. */
async function notes() {
  const tab = createDocumentTab('slides')
  const { store } = tab
  const slide = expectDefined(
    [...store.graph.getAllNodes()].find((node) => node.type === 'SLIDE'),
    'slide'
  ).id
  store.focusSlide(slide)
  await saved(tab)
  const host = page.mount(SlideNotes, {}, provided(store))
  const field = expectDefined(host.querySelector('textarea'), 'notes field')
  return {
    store,
    tab,
    field,
    kept: () => slideSettings(expectDefined(store.graph.getNode(slide), 'slide'))?.notes
  }
}

/** What the position controls give the field, as far as it is used here. */
type PositionSlot = {
  xValue: number
  actions: Record<'updateProp' | 'commitProp', (key: string, ...values: number[]) => void> & {
    cancelProp(key: string): void
  }
}

/** The X field of a layer at 10 in a saved document. */
async function position() {
  const store = createEditorStore(new SceneGraph())
  const layer = store.createShape('RECTANGLE', 10, 20, 30, 40)
  store.select([layer])
  await saved(createTab(store))
  const host = page.mount(
    {
      render: () =>
        h(PositionControlsRoot, null, {
          default: ({ xValue, actions }: PositionSlot) =>
            h(NumberField, {
              modelValue: xValue,
              'onUpdate:modelValue': (value: number) => actions.updateProp('x', value),
              onCommit: (value: number, previous: number) =>
                actions.commitProp('x', value, previous),
              onCancel: () => actions.cancelProp('x')
            })
        })
    },
    {},
    provided(store)
  )
  expectDefined(host.querySelector<HTMLElement>('[data-slot="root"]'), 'field').focus()
  await nextTick()
  await nextTick()
  const field = expectDefined(host.querySelector('input'), 'open number field')
  return { store, field, kept: () => store.graph.getNode(layer)?.x }
}

/** The open name field of a layer called Sun, as its row in the layers panel shows it. */
async function layerName() {
  const store = createEditorStore(new SceneGraph())
  const layer = store.createShape('RECTANGLE', 10, 20, 30, 40)
  store.renameNode(layer, 'Sun')
  await saved(createTab(store))
  const rename = useInlineRename((id, name) => store.renameNode(id, name))
  rename.start(layer, 'Sun')
  const host = page.mount(
    LayerTreeRenameRow,
    {
      node: expectDefined(store.graph.getNode(layer), 'layer'),
      hasChildren: false,
      expanded: false,
      padLeft: '0px',
      actions: {},
      renameControls: rename
    },
    provided(store)
  )
  await settle()
  const field = expectDefined(host.querySelector('input'), 'open layer name')
  return { store, field, kept: () => store.graph.getNode(layer)?.name }
}

/** The open name field of a page called Beach, as the list of pages shows it. */
async function pageName() {
  const store = createEditorStore(new SceneGraph())
  const pageId = store.state.currentPageId
  store.renamePage(pageId, 'Beach')
  await saved(createTab(store))
  const rename = useInlineRename((id, name) => store.renamePage(id, name))
  rename.start(pageId, 'Beach')
  const host = page.mount(PageRenameRow, { pageId, name: 'Beach', rename, ui: {} }, provided(store))
  await settle()
  const field = expectDefined(host.querySelector('input'), 'open page name')
  return { store, field, kept: () => store.graph.getNode(pageId)?.name }
}

/** A new note on a layer, in the form that saves it once it closes. */
async function layerNote() {
  const store = createEditorStore(new SceneGraph())
  const layer = store.createShape('RECTANGLE', 10, 20, 30, 40)
  await saved(createTab(store))
  store.openAnnotation({ kind: 'annotation', nodeId: layer, index: null })
  const host = page.mount(
    AnnotationForm,
    { nodeId: layer, index: null, disabled: false, onClose: () => store.openAnnotation(null) },
    provided(store)
  )
  const field = expectDefined(host.querySelector('textarea'), 'note field')
  return {
    store,
    field,
    kept: () => store.graph.getNode(layer)?.annotations.map(({ text }) => text)
  }
}

/** A measurement's text, in the form that saves it once it closes. */
async function measurementText() {
  const store = createEditorStore(new SceneGraph())
  const from = store.createShape('RECTANGLE', 0, 0, 30, 40)
  const to = store.createShape('RECTANGLE', 100, 0, 30, 40)
  const id = expectDefined(
    store.addMeasurement({ nodeId: from, side: 'RIGHT' }, { nodeId: to, side: 'LEFT' }),
    'measurement'
  )
  await saved(createTab(store))
  const host = page.mount(MeasurementForm, { id, distance: '70', disabled: false }, provided(store))
  const field = expectDefined(host.querySelector('input'), 'measurement field')
  return { store, field, kept: () => store.getMeasurement(id)?.freeText }
}

/** Waits for what the page answers the window, which first tidies up for up to a second. */
async function answered() {
  for (let i = 0; i < 100 && asked.length === 0; i++) await later(10)
  await settle()
  return asked.splice(0)
}

describe('text edited on the canvas', () => {
  test('asks as soon as something is typed, and keeps the caret where it is', async () => {
    const store = createEditorStore(new SceneGraph())
    const text = store.createShape('TEXT', 0, 0, 100, 20)
    await saved(createTab(store))
    const input = document.createElement('textarea')
    input.setAttribute('data-canvas-text-input', '')
    document.body.append(input)
    input.focus()
    expect(pageAsksBeforeLeaving()).toBe(false)
    store.graph.updateNode(text, { text: 'Sunny' })
    expect(pageAsksBeforeLeaving()).toBe(true)
    expect(document.activeElement).toBe(input)
  })
})

describe('closing the window from a field that is still open', () => {
  test('asks about notes typed and not entered', async () => {
    const { field, kept } = await notes()
    type(field, 'Say hello')
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    expect(closePrompt.value).not.toBeNull()
    expect(kept()).toBe('Say hello')
  })

  test('asks about a layer name typed and not entered, which one undo takes back', async () => {
    const { store, field, kept } = await layerName()
    type(field, 'Moon')
    expect(store.hasUnsavedChanges()).toBe(false)
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    answerClosePrompt('cancel')
    expect(await answered()).toEqual(['stay'])
    expect(kept()).toBe('Moon')
    store.undoAction()
    expect(kept()).toBe('Sun')
    expect(store.hasUnsavedChanges()).toBe(false)
  })

  test('asks about a page name typed and not entered', async () => {
    const { field, kept } = await pageName()
    type(field, 'Forest')
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    expect(kept()).toBe('Forest')
  })

  test('asks about a new note on a layer, closes its form, and keeps one note', async () => {
    const { store, field, kept } = await layerNote()
    type(field, 'Make it warmer')
    expect(store.hasUnsavedChanges()).toBe(false)
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    answerClosePrompt('cancel')
    expect(await answered()).toEqual(['stay'])
    expect(store.state.annotations.open).toBeNull()
    expect(kept()).toEqual(['Make it warmer'])
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    expect(kept()).toEqual(['Make it warmer'])
    store.undoAction()
    expect(kept()).toEqual([])
  })

  test("asks about a measurement's text typed and not entered", async () => {
    const { store, field, kept } = await measurementText()
    type(field, 'one hand')
    expect(store.hasUnsavedChanges()).toBe(false)
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    expect(kept()).toBe('one hand')
  })

  test('asks about a sum typed into a number field and not entered', async () => {
    const { store, field, kept } = await position()
    type(field, '10+5')
    expect(store.hasUnsavedChanges()).toBe(false)
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    expect(kept()).toBe(15)
  })

  test('after Cancel the window stays, and one undo takes the value back', async () => {
    const { store, field, kept } = await position()
    type(field, '10+5')
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    answerClosePrompt('cancel')
    expect(await answered()).toEqual(['stay'])
    expect(kept()).toBe(15)
    store.undoAction()
    expect(kept()).toBe(10)
    expect(store.hasUnsavedChanges()).toBe(false)
  })

  test('drops a value the field refuses, as leaving it does, and goes without asking', async () => {
    const { store, field, kept } = await position()
    type(field, '10+')
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['leave'])
    expect(kept()).toBe(10)
    expect(store.hasUnsavedChanges()).toBe(false)
  })

  test('goes without asking from a field nothing was typed in', async () => {
    const { field } = await notes()
    field.focus()
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['leave'])
  })

  test('commits what is typed while the question waits, so an old answer loses nothing', async () => {
    const { store, field, kept } = await notes()
    type(field, 'Say hello')
    tell({ tell: 'close' })
    expect(await answered()).toEqual(['wait'])
    type(field, 'Say hello twice')
    // The save the person chose wrote only what was there when it began.
    store.saveFigFile = async () => {
      store.markDocumentSaved()
      return true
    }
    store.markDocumentSaved()
    answerClosePrompt('save')
    expect(await answered()).toEqual(['stay'])
    expect(kept()).toBe('Say hello twice')
    expect(store.hasUnsavedChanges()).toBe(true)
  })
})

describe('other ways of closing from a field that is still open', () => {
  test('the browser asks before the page is left', async () => {
    const { field, kept } = await notes()
    type(field, 'Say hello')
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(kept()).toBe('Say hello')
  })

  test('closing its tab asks, and Cancel keeps the tab and the value', async () => {
    const { tab, field, kept } = await notes()
    type(field, 'Say hello')
    const closing = closeTab(tab.id)
    await settle()
    expect(closePrompt.value).not.toBeNull()
    answerClosePrompt('cancel')
    await closing
    expect(getTabsSnapshot()).toContain(tab)
    expect(kept()).toBe('Say hello')
  })

  test('closing another tab, as an agent does, leaves the field alone', async () => {
    const other = await saved(createTab(createEditorStore(new SceneGraph())))
    const { field, kept } = await notes()
    type(field, 'Say hel')
    await closeTab(other.id, 'save')
    expect(getTabsSnapshot()).not.toContain(other)
    expect(document.activeElement).toBe(field)
    expect(kept()).toBe('')
  })

  test('quitting asks', async () => {
    const { field } = await notes()
    type(field, 'Say hello')
    const quitting = confirmAppExit()
    await settle()
    expect(closePrompt.value).not.toBeNull()
    answerClosePrompt('cancel')
    expect(await quitting).toBe(false)
  })

  test('an editor that hands its documents to another page hands the value over too', async () => {
    const { field, kept } = await notes()
    type(field, 'Say hello')
    let handed: string | undefined
    const leaving = leave(false, async () => {
      handed = kept()
      throw new Error('not taken')
    })
    await expect(leaving).rejects.toThrow('not taken')
    expect(handed).toBe('Say hello')
  })
})
