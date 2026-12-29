import { describe, expect, test } from 'bun:test'

import { encodeArchive, open } from '#core-tests/helpers/fig/archive'
import { layerNamed, recordsOf } from '#core-tests/helpers/fig/patch'

import { createEditor } from '@open-pencil/core'
import { exportFigFile, parseFigFile } from '@open-pencil/core/io/formats/fig'
import { parseFigBuffer } from '@open-pencil/fig'
import { initCodec, type NodeChange } from '@open-pencil/kiwi/fig/codec'
import { SceneGraph } from '@open-pencil/scene-graph'
import { recordInstanceOverride } from '@open-pencil/scene-graph/instances'
import {
  defaultInteraction,
  defaultPrototypeTransition,
  linkTargets,
  type PrototypeInteraction
} from '@open-pencil/scene-graph/prototype'
import { easingPreset } from '@open-pencil/scene-graph/variables'

import { releaseFigArchive } from '#core/kiwi/fig/session/archive/access'

/** A page of two screens and a dialog, with a button on the first screen. */
function screens() {
  const graph = new SceneGraph()
  const [page] = graph.getPages()
  const screen = (name: string, x: number) =>
    graph.createNode('FRAME', page.id, { name, x, width: 100, height: 200 })
  const home = screen('Home', 0)
  const detail = screen('Detail', 200)
  const dialog = screen('Dialog', 400)
  const button = graph.createNode('RECTANGLE', home.id, { name: 'Button', width: 40, height: 20 })
  return { graph, page, home, detail, dialog, button }
}

const reopen = async (graph: SceneGraph) =>
  parseFigFile((await exportFigFile(graph)).slice().buffer)

function recordNamed(bytes: Uint8Array, name: string): NodeChange {
  const record = [...recordsOf(bytes).values()].find((item) => item.name === name)
  if (!record) throw new Error(`No record named ${name}`)
  return record
}

describe('prototypes in a .fig', () => {
  test('every trigger, action and animation comes back as it was', async () => {
    const { graph, home, detail, dialog, button } = screens()
    const link = (targetId: string) => ({
      type: 'NODE' as const,
      targetId,
      navigation: 'NAVIGATE' as const,
      transition: defaultPrototypeTransition()
    })
    const interactions: PrototypeInteraction[] = [
      {
        id: '7:1',
        trigger: { type: 'ON_CLICK' },
        actions: [
          {
            ...link(detail.id),
            transition: {
              style: 'PUSH_FROM_RIGHT',
              duration: 0.45,
              easing: { easing: 'CUSTOM_CUBIC', bezier: { x1: 0.25, y1: 0, x2: 0.5, y2: 1 } },
              matchLayers: true
            },
            preserveScroll: true
          }
        ]
      },
      {
        id: '7:2',
        trigger: { type: 'MOUSE_ENTER', delay: 0.2 },
        actions: [{ ...link(dialog.id), navigation: 'OVERLAY', overlayOffset: { x: 10, y: 20 } }]
      },
      {
        id: '7:3',
        trigger: { type: 'ON_KEY_DOWN', keyCodes: [17, 13] },
        actions: [
          { type: 'URL', url: 'https://example.com', newTab: true },
          { type: 'BACK' },
          { type: 'CLOSE' }
        ]
      },
      { id: '7:4', trigger: { type: 'AFTER_TIMEOUT', delay: 0.8 }, actions: [{ type: 'NONE' }] },
      {
        id: '7:5',
        trigger: { type: 'ON_HOVER' },
        actions: [
          {
            ...link(button.id),
            navigation: 'SCROLL_TO',
            scrollOffset: { x: 0, y: -8 },
            transition: { style: 'SCROLL_ANIMATE', duration: 0.3, easing: easingPreset('LINEAR') }
          }
        ]
      },
      {
        id: '7:6',
        trigger: { type: 'DRAG' },
        actions: [
          {
            ...link(dialog.id),
            navigation: 'SWAP',
            transition: {
              style: 'SMART_ANIMATE',
              duration: 1,
              easing: easingPreset('SPRING_PRESET_ONE')
            }
          }
        ]
      }
    ]
    graph.updateNode(button.id, { interactions, scrollBehavior: 'FIXED' })
    graph.updateNode(home.id, {
      flowStart: { name: 'Checkout', description: 'Buy it', position: '#' },
      scrollDirection: 'VERTICAL'
    })
    graph.updateNode(dialog.id, {
      overlaySettings: {
        position: 'BOTTOM_CENTER',
        closeOnClickOutside: true,
        background: { r: 0, g: 0, b: 0, a: 0.25 }
      }
    })

    const reopened = await reopen(graph)
    const back = layerNamed(reopened, 'Button')
    const targets = new Map(
      ['Detail', 'Dialog', 'Button'].map((name) => [
        layerNamed(reopened, name).id,
        layerNamed(graph, name).id
      ])
    )
    const renamed = structuredClone(back.interactions)
    for (const { actions } of renamed)
      for (const action of actions)
        if (action.type === 'NODE') action.targetId = targets.get(action.targetId ?? '') ?? null
    expect(renamed).toEqual(interactions)
    expect(back.scrollBehavior).toBe('FIXED')
    expect(layerNamed(reopened, 'Home')).toMatchObject({
      flowStart: { name: 'Checkout', description: 'Buy it', position: '#' },
      scrollDirection: 'VERTICAL'
    })
    expect(layerNamed(reopened, 'Dialog').overlaySettings).toEqual({
      position: 'BOTTOM_CENTER',
      closeOnClickOutside: true,
      background: { r: 0, g: 0, b: 0, a: 0.25 }
    })
  })

  test('the records are the ones Figma reads', async () => {
    const { graph, home, detail, button } = screens()
    graph.updateNode(button.id, { interactions: [defaultInteraction('7:1', detail.id)] })
    graph.updateNode(home.id, { flowStart: { name: 'Flow 1', description: '' } })
    const bytes = await exportFigFile(graph)
    expect(recordNamed(bytes, 'Button').prototypeInteractions).toMatchObject([
      {
        id: { sessionID: 7, localID: 1 },
        event: { interactionType: 'ON_CLICK' },
        actions: [
          {
            connectionType: 'INTERNAL_NODE',
            navigationType: 'NAVIGATE',
            transitionType: 'INSTANT_TRANSITION',
            transitionNodeID: recordNamed(bytes, 'Detail').guid
          }
        ],
        isDeleted: false
      }
    ])
    expect(recordNamed(bytes, 'Home').prototypeStartingPoint).toMatchObject({ name: 'Flow 1' })
  })

  test('an action goes by the trigger of its interaction, never by one it holds itself', async () => {
    const { graph, button } = screens()
    const data = {
      connectionType: 'URL',
      connectionURL: 'https://known.example/',
      event: { interactionType: 'ON_CLICK' }
    }
    graph.updateNode(button.id, {
      interactions: [
        {
          id: '7:1',
          trigger: { type: 'AFTER_TIMEOUT', delay: 1 },
          actions: [{ type: 'OTHER', kind: 'X', data }]
        }
      ]
    })
    const [interaction] = layerNamed(await reopen(graph), 'Button').interactions
    expect(interaction.trigger).toEqual({ type: 'AFTER_TIMEOUT', delay: 1 })
    expect(interaction.actions).toEqual([{ type: 'URL', url: data.connectionURL }])
  })

  test('a link to a layer that is gone opens as one going nowhere', async () => {
    const { graph, detail, button } = screens()
    graph.updateNode(button.id, { interactions: [defaultInteraction('7:1', detail.id)] })
    graph.deleteNode(detail.id)
    const back = layerNamed(await reopen(graph), 'Button')
    expect(back.interactions).toHaveLength(1)
    expect(linkTargets(back)).toEqual([])
  })
})

/** The two screens as a Figma file with `edit` made to its records. */
async function figmaFile(edit: (named: (name: string) => NodeChange) => void) {
  await initCodec()
  const parsed = parseFigBuffer((await exportFigFile(screens().graph)).slice().buffer)
  edit((name) => {
    const record = parsed.nodeChanges.find((item) => item.name === name)
    if (!record) throw new Error(`No record named ${name}`)
    return record
  })
  return encodeArchive(parsed)
}

/** What Figma saves for a conditional, a removed interaction and one never given a trigger. */
function unmodelled(target: unknown) {
  return [
    {
      id: { sessionID: 9, localID: 1 },
      event: {},
      actions: [{ transitionType: 'MOVE_FROM_LEFT' }]
    },
    {
      id: { sessionID: 9, localID: 2 },
      event: { interactionType: 'ON_CLICK', interactionMaintained: true },
      actions: [
        {
          connectionType: 'INTERNAL_NODE',
          navigationType: 'NAVIGATE',
          transitionNodeID: target,
          transitionType: 'DISSOLVE',
          transitionDuration: 0.25,
          easingType: 'OUT_CUBIC',
          transitionResetVideoPosition: true
        },
        { connectionType: 'UPDATE_MEDIA_RUNTIME', transitionDuration: 0.5 }
      ],
      isDeleted: false
    },
    { id: { sessionID: 9, localID: 3 }, event: {}, actions: [], isDeleted: true }
  ]
}

describe('prototypes a file already has', () => {
  for (const patching of [true, false]) {
    const name = patching ? 'the patching save' : 'the full export'

    test(`${name} keeps what it does not model, and writes an edited link over it`, async () => {
      const bytes = await figmaFile((named) => {
        named('Button').prototypeInteractions = unmodelled(named('Detail').guid)
      })
      const saved = recordNamed(bytes, 'Button').prototypeInteractions
      const editor = createEditor({ graph: await open(bytes) })
      if (!patching) releaseFigArchive(editor.graph)
      const button = layerNamed(editor.graph, 'Button')
      expect(button.interactions).toHaveLength(1)
      expect(button.interactions[0].actions[1]).toMatchObject({
        type: 'OTHER',
        kind: 'UPDATE_MEDIA_RUNTIME'
      })

      // An edit elsewhere on the layer leaves its interactions exactly as they were.
      editor.updateNode(button.id, { opacity: 0.5 })
      const untouched = recordNamed(await exportFigFile(editor.graph), 'Button')
      expect(untouched.opacity).toBe(0.5)
      expect(untouched.prototypeInteractions).toEqual(saved)

      const dialog = layerNamed(editor.graph, 'Dialog')
      editor.retargetLink(button.id, 0, [0], dialog.id)
      const relinked = await exportFigFile(editor.graph)
      const records = recordNamed(relinked, 'Button').prototypeInteractions as NodeChange[]
      expect(records.map((record) => record.isDeleted ?? false)).toEqual([false, false, true])
      const [interaction] = records
      expect(interaction).toMatchObject({
        event: { interactionType: 'ON_CLICK', interactionMaintained: true },
        actions: [
          {
            transitionNodeID: recordNamed(relinked, 'Dialog').guid,
            transitionType: 'DISSOLVE',
            transitionResetVideoPosition: true
          },
          { connectionType: 'UPDATE_MEDIA_RUNTIME', transitionDuration: 0.5 }
        ]
      })
      const again = await open(relinked)
      expect(linkTargets(layerNamed(again, 'Button'))).toEqual([layerNamed(again, 'Dialog').id])

      editor.removeInteraction([button.id], 0)
      const without = await open(await exportFigFile(editor.graph))
      expect(layerNamed(without, 'Button').interactions).toEqual([])
    })

    test(`${name} writes flows, scrolling and overlays, and takes them away`, async () => {
      const bytes = await figmaFile((named) => {
        named('Home').prototypeStartingPoint = { name: 'Flow 1', description: '', position: '!' }
        named('Home').scrollDirection = 'BOTH'
        named('Dialog').overlayPositionType = 'TOP_LEFT'
        named('Dialog').overlayBackgroundInteraction = 'CLOSE_ON_CLICK_OUTSIDE'
      })
      const editor = createEditor({ graph: await open(bytes) })
      if (!patching) releaseFigArchive(editor.graph)
      const id = (layer: string) => layerNamed(editor.graph, layer).id
      expect(layerNamed(editor.graph, 'Home').flowStart?.name).toBe('Flow 1')
      editor.removeFlowStart([id('Home')])
      editor.setScrollDirection([id('Home')], 'NONE')
      editor.setOverlaySettings([id('Dialog')], { closeOnClickOutside: false })
      editor.addFlowStart([id('Detail')])
      const saved = await open(await exportFigFile(editor.graph))
      expect(layerNamed(saved, 'Home')).toMatchObject({ flowStart: null, scrollDirection: 'NONE' })
      expect(layerNamed(saved, 'Dialog').overlaySettings).toEqual({
        position: 'TOP_LEFT',
        closeOnClickOutside: false,
        background: null
      })
      expect(layerNamed(saved, 'Detail').flowStart?.name).toBe('Flow 1')
    })
  }
})

describe('prototypes of components in a .fig', () => {
  /** A button component linked to a screen, with an instance and the layer inside it. */
  function linked() {
    const { graph, page, home, detail, dialog } = screens()
    const component = graph.createNode('COMPONENT', page.id, { name: 'Card', x: 600 })
    const body = graph.createNode('RECTANGLE', component.id, { name: 'Body' })
    graph.updateNode(component.id, { interactions: [defaultInteraction('8:1', detail.id)] })
    graph.updateNode(body.id, { interactions: [defaultInteraction('8:2', detail.id)] })
    const make = (name: string) => {
      const instance = graph.createInstance(component.id, home.id, { name })
      if (!instance) throw new Error('No instance')
      return { instance, body: graph.getChildren(instance.id)[0] }
    }
    return { graph, detail, dialog, make }
  }

  test("an instance's own links, its cleared ones and the component's come back apart", async () => {
    const { graph, dialog, make } = linked()
    make('Same')
    const own = make('Own')
    const cleared = make('Cleared')
    const change = (id: string, interactions: PrototypeInteraction[]) => {
      graph.updateNode(id, { interactions })
      recordInstanceOverride(graph, id, ['interactions'])
    }
    change(own.instance.id, [defaultInteraction('9:1', dialog.id)])
    change(own.body.id, [defaultInteraction('9:2', dialog.id)])
    change(cleared.instance.id, [])
    change(cleared.body.id, [])

    const bytes = await exportFigFile(graph)
    const reopened = await parseFigFile(bytes.slice().buffer)
    const targets = (name: string) => {
      const instance = layerNamed(reopened, name)
      return [instance, reopened.getChildren(instance.id)[0]].map((node) =>
        linkTargets(node).map((id) => reopened.getNode(id)?.name)
      )
    }
    expect(targets('Same')).toEqual([['Detail'], ['Detail']])
    expect(targets('Own')).toEqual([['Dialog'], ['Dialog']])
    expect(targets('Cleared')).toEqual([[], []])
    // Figma keeps an inherited interaction an instance removed as a deleted one.
    expect(recordNamed(bytes, 'Cleared').prototypeInteractions).toMatchObject([
      { id: { sessionID: 8, localID: 1 }, isDeleted: true }
    ])

    // Reopened, the overrides still hold against their component.
    const component = layerNamed(reopened, 'Card')
    const body = reopened.getChildren(component.id)[0]
    const home = layerNamed(reopened, 'Home').id
    reopened.updateNode(component.id, { interactions: [defaultInteraction('8:1', home)] })
    reopened.updateNode(body.id, { interactions: [defaultInteraction('8:2', home)] })
    reopened.syncInstances(component.id)
    expect(targets('Same')).toEqual([['Home'], ['Home']])
    expect(targets('Own')).toEqual([['Dialog'], ['Dialog']])
    expect(targets('Cleared')).toEqual([[], []])
  })
})
