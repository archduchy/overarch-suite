import 'fake-indexeddb/auto'
import { describe, expect, test } from 'bun:test'

import { parseColor } from '@open-pencil/scene-graph/color'
import { writeComments } from '@open-pencil/scene-graph/comments'

import { listOpenDocuments } from '@/app/shell/handover/leave'
import { toast } from '@/app/shell/ui'
import { allTabs, closeTab, createDocumentTab, getActiveTabId, getTabById } from '@/app/tabs'
import {
  doTourStep,
  keepTourDocument,
  nextTourStep,
  startTour,
  stopTour,
  type TOUR_STEPS,
  tourRun,
  tourStep,
  type TourRun
} from '@/app/tour'

import { later } from '#tests/helpers/async'
import { runningTour, useTourPage } from '#tests/helpers/tour/page'

const { home } = useTourPage()

async function tourAt(id: (typeof TOUR_STEPS)[number]['id']): Promise<TourRun> {
  await startTour()
  while (tourStep.value && tourStep.value.id !== id) nextTourStep()
  return runningTour()
}

const said = () => toast.toasts.value.map(({ message }) => message)

/** Something a person may do that no step asks for, by what it is. */
const OWN: Record<string, (run: TourRun) => void> = {
  'a new layer': ({ store }) => void store.createShape('RECTANGLE', 400, 0, 80, 80),
  'a layer painted that no step paints': ({ store, layers }) =>
    store.updateNodeWithUndo(
      layers.ball,
      { fills: [{ type: 'SOLID', color: parseColor('#00ff00'), opacity: 1, visible: true }] },
      'Change fill color'
    ),
  'the wrong layer moved': ({ store, layers }) =>
    store.updateNodeWithUndo(layers.title, { x: 5 }, 'Move'),
  'another word changed': ({ store, layers }) =>
    store.updateNodeWithUndo(layers.word, { text: 'Go' }, 'Edit text'),
  'a second fill on the button': ({ store, layers }) => {
    const [fill] = store.graph.getNode(layers.button)?.fills ?? []
    store.updateNodeWithUndo(layers.button, { fills: [fill, fill] }, 'Add fill')
  },
  'other export settings': ({ store, layers }) =>
    store.updateNodeWithUndo(
      layers.screen,
      { exportSettings: [{ scale: 2, format: 'jpg' }] },
      'Export settings'
    ),
  'a layer deleted': ({ store, layers }) => {
    store.select([layers.ball])
    store.deleteSelected()
  },
  'a name for the document': ({ store }) => (store.state.documentName = 'Shop'),
  'a second page': ({ store }) => void store.addPage('Ideas'),
  'a shape added and then moved': ({ store }) => {
    const id = store.createShape('RECTANGLE', 400, 0, 80, 80)
    store.updateNodeWithUndo(id, { x: 10, y: 10 }, 'Move')
  },
  'an imported picture': ({ store }) => {
    const id = store.createShape('RECTANGLE', 400, 0, 80, 80)
    store.graph.images.set('hash', new Uint8Array([1]))
    store.updateNodeWithUndo(
      id,
      {
        fills: [
          {
            type: 'IMAGE',
            imageHash: 'hash',
            imageScaleMode: 'FILL',
            color: parseColor('#ffffff'),
            opacity: 1,
            visible: true
          }
        ]
      },
      'Place'
    )
  },
  'a comment': ({ store }) =>
    writeComments(store.graph, [
      {
        id: 'thread',
        pageId: store.state.currentPageId,
        x: 10,
        y: 10,
        author: 'Me',
        text: 'Later',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        resolved: false,
        replies: []
      }
    ]),
  'a variable': ({ store }) => {
    const { id } = store.graph.createCollection('Colors')
    store.addVariable({ ...store.graph.createVariable('Main', 'COLOR', id), id: 'own' })
  },
  'a style': ({ store, layers }) =>
    void store.createStyle({ kind: 'fill', name: 'Main', fromNodeId: layers.ball }),
  'a path still under the pen': ({ store }) => {
    store.setTool('PEN')
    store.penAddVertex(400, 10)
  },
  'another color profile': ({ store }) => store.setDocumentColorSpace('display-p3'),
  'a change outside the history, as an agent makes': ({ store }) =>
    store.graph.updateNode(store.state.currentPageId, { name: 'Ideas' })
}

describe('work of the person’s own in the tour', () => {
  test.each(Object.keys(OWN))('%s keeps the document open when the tour stops', async (what) => {
    const run = await tourAt('move')
    expect(run.store.state.practice).toBe(true)
    OWN[what](run)
    expect(run.store.state.practice).toBe(false)
    await stopTour()
    expect(tourRun.value).toBeNull()
    expect(getTabById(run.tabId)?.store).toBe(run.store)
    expect(getActiveTabId()).toBe(run.tabId)
    expect(said()).toHaveLength(1)
    expect(said()[0]).toContain(`“${run.store.state.documentName}” stays open`)
  })

  test('what the steps ask for is none, however it is done', async () => {
    const { store, layers, tabId } = await tourAt('text')
    store.startTextEditing(layers.title)
    store.graph.updateNode(layers.title, { text: 'Good morning' })
    store.commitTextEdit()
    nextTourStep()
    await doTourStep()
    nextTourStep()
    // Off the screen and onto the page.
    store.updateNodeWithUndo(layers.ball, { x: 5, y: 9 }, 'Move')
    store.reparentNodes([layers.ball], store.state.currentPageId)
    nextTourStep()
    await doTourStep()
    nextTourStep()
    nextTourStep()
    expect(tourStep.value).toBeUndefined()
    expect(store.state.practice).toBe(true)
    await stopTour()
    expect(getTabById(tabId)).toBeUndefined()
    expect(getActiveTabId()).toBe(home())
  })

  test('taken back by the person it no longer counts', async () => {
    const run = await tourAt('move')
    OWN['a new layer'](run)
    run.store.undoAction()
    expect(run.store.state.practice).toBe(true)
    await stopTour()
    expect(getTabById(run.tabId)).toBeUndefined()
  })

  test('taken back because the step about undo asks, it still counts', async () => {
    const run = await tourAt('move')
    OWN['a new layer'](run)
    nextTourStep()
    run.store.undoAction()
    await stopTour()
    expect(getTabById(run.tabId)?.store.undo.canRedo).toBe(true)
  })

  test('changed by "Do it for me" it still counts', async () => {
    const run = await tourAt('color')
    OWN['a second fill on the button'](run)
    await doTourStep()
    await stopTour()
    expect(getTabById(run.tabId)).toBeDefined()
  })

  test('begun and not ended, as words being typed, it counts', async () => {
    const run = await tourAt('move')
    const { store, layers } = run
    store.startTextEditing(layers.word)
    store.graph.updateNode(layers.word, { text: 'Go' })
    await stopTour()
    expect(store.graph.getNode(layers.word)?.text).toBe('Go')
    expect(getTabById(run.tabId)).toBeDefined()
  })

  test('export settings of their own are left as they are by the last step', async () => {
    const run = await tourAt('move')
    OWN['other export settings'](run)
    nextTourStep()
    nextTourStep()
    expect(tourStep.value?.id).toBe('save')
    const { store, layers } = run
    expect(store.graph.getNode(layers.screen)?.exportSettings).toEqual([
      { scale: 2, format: 'jpg' }
    ])
  })

  test('going to another tab leaves it open too', async () => {
    const own = createDocumentTab('design')
    const run = await tourAt('move')
    OWN['a new layer'](run)
    const { switchTab } = await import('@/app/tabs')
    switchTab(own.id)
    await later(50)
    expect(tourRun.value).toBeNull()
    expect(getActiveTabId()).toBe(own.id)
    expect(getTabById(run.tabId)).toBeDefined()
    expect(said()).toHaveLength(1)
  })

  test('it asks to be saved, has a recovery copy, and goes along to another window', async () => {
    const run = await tourAt('move')
    const dirty = () => allTabs.value.find(({ id }) => id === run.tabId)?.isDirty
    let copies = 0
    const { keepNewDocument } = run.store
    run.store.keepNewDocument = () => {
      copies++
      keepNewDocument()
    }
    expect(dirty()).toBe(false)
    OWN['a new layer'](run)
    expect(dirty()).toBe(true)
    expect(copies).toBe(1)
    const { documents } = await listOpenDocuments(false)
    expect(documents.map(({ id }) => id)).toContain(run.tabId)
  })

  test('its tab closed by the person says nothing of staying open', async () => {
    const run = await tourAt('move')
    OWN['a new layer'](run)
    await closeTab(run.tabId, 'discard')
    await later(20)
    expect(tourRun.value).toBeNull()
    expect(said()).toEqual([])
  })

  test('at the end the document stays as well, and the end card has said so', async () => {
    const run = await tourAt('save')
    OWN['a new layer'](run)
    nextTourStep()
    await stopTour()
    expect(getTabById(run.tabId)).toBeDefined()
    expect(said()).toEqual([])
  })

  test('a screen kept with only the steps’ changes has a recovery copy as well', async () => {
    const run = await tourAt('text')
    await doTourStep()
    let copies = 0
    run.store.keepNewDocument = () => void copies++
    await keepTourDocument()
    expect(copies).toBe(1)
  })
})
