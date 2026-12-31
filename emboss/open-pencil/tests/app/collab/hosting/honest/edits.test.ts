/**
 * Ordinary edits by a guest, made through the editor's own commands, pass the host's checks: the
 * guest is neither refused nor reloaded, both hold the same layers, and the host saves a `.fig`
 * that opens with them.
 */
import { afterEach, describe, expect, test } from 'bun:test'

import { parseFigFile, populateAllFigPages } from '@open-pencil/core/io/formats/fig'
import type { SceneNode } from '@open-pencil/scene-graph'
import { expectDefined } from '@open-pencil/test-support/assert'

import type { EditorStore } from '@/app/editor/session'

import { lost, reopened, stale, untilSynced } from '#tests/helpers/collab/honest/apart'
import { endBoards, held, shared } from '#tests/helpers/collab/honest/board'
import { lostFromLoop } from '#tests/helpers/collab/honest/loop'

afterEach(endBoards)

/** Two components, an instance of the first, loose layers and a text in two styles. */
function kit(store: EditorStore) {
  const { graph } = store
  const page = store.state.currentPageId
  const component = (name: string, x: number) => {
    const main = graph.createNode('COMPONENT', page, { name, x, width: 100, height: 60 })
    const body = graph.createNode('RECTANGLE', main.id, { name: 'Body', width: 100, height: 40 })
    const title = graph.createNode('TEXT', main.id, {
      name: 'Title',
      text: `${name} title`,
      y: 40,
      width: 100,
      height: 20
    })
    return { id: main.id, body: body.id, title: title.id }
  }
  const card = component('Card', 0)
  const other = component('Other', 200)
  const inst = expectDefined(graph.createInstance(card.id, page, { name: 'Inst', y: 200 }), 'inst')
  const frame = graph.createNode('FRAME', page, { name: 'Frame', y: 400 }).id
  const loose = graph.createNode('RECTANGLE', page, { name: 'Loose', x: 300, y: 400 }).id
  const mixed = graph.createNode('TEXT', page, {
    name: 'Mixed',
    text: 'Bold then plain',
    y: 600,
    width: 200,
    height: 20,
    styleRuns: [{ start: 0, length: 4, style: { fontWeight: 700 } }]
  }).id
  return { card, other, inst: inst.id, frame, loose, mixed }
}

type Kit = ReturnType<typeof kit>
const RED = { type: 'SOLID' as const, color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 1, visible: true }

/** The layer of an instance that shows the component's layer of this name. */
function inside(store: EditorStore, instanceId: string, name: string): string {
  return expectDefined(
    store.graph.getChildren(instanceId).find((node) => node.name === name),
    name
  ).id
}

const selected = (store: EditorStore) => [...store.state.selectedIds]

async function copyPaste(store: EditorStore, id: string) {
  store.select([id])
  const payload = await store.prepareCopy()
  await store.pasteSnapshot(expectDefined(payload.snapshot, 'snapshot'))
}

const edits: [string, (guest: EditorStore, k: Kit, step: () => Promise<void>) => unknown][] = [
  [
    'makes a component of a layer',
    (guest, k) => {
      guest.select([k.loose])
      guest.createComponentFromSelection()
      expect(guest.graph.getNode(selected(guest)[0])?.type).toBe('COMPONENT')
    }
  ],
  [
    'makes a component around two layers',
    (guest, k) => {
      guest.select([k.loose, k.mixed])
      guest.createComponentFromSelection()
      expect(guest.graph.getNode(selected(guest)[0])?.type).toBe('COMPONENT')
    }
  ],
  [
    'makes a component and undoes it',
    async (guest, k, step) => {
      guest.select([k.loose, k.mixed])
      guest.createComponentFromSelection()
      await step()
      guest.undoAction()
    }
  ],
  [
    'creates an instance',
    (guest, k) => {
      expect(guest.createInstanceFromComponent(k.card.id)).toBeTruthy()
    }
  ],
  [
    'creates an instance inside a frame',
    (guest, k) => {
      expect(guest.createInstanceFromComponent(k.card.id, 0, 0, k.frame)).toBeTruthy()
    }
  ],
  [
    'duplicates a component',
    (guest, k) => {
      guest.select([k.card.id])
      guest.duplicateSelected()
    }
  ],
  [
    'duplicates an instance',
    (guest, k) => {
      guest.select([k.inst])
      guest.duplicateSelected()
    }
  ],
  [
    'duplicates a text in two styles',
    (guest, k) => {
      guest.select([k.mixed])
      guest.duplicateSelected()
      expect(guest.graph.getNode(selected(guest)[0])?.styleRuns).toHaveLength(1)
    }
  ],
  ['copies and pastes a component', (guest, k) => copyPaste(guest, k.card.id)],
  ['copies and pastes an instance', (guest, k) => copyPaste(guest, k.inst)],
  ['copies and pastes a text in two styles', (guest, k) => copyPaste(guest, k.mixed)],
  [
    'detaches an instance',
    (guest, k) => {
      guest.select([k.inst])
      guest.detachInstance()
      expect(guest.graph.getNode(selected(guest)[0])?.type).toBe('FRAME')
    }
  ],
  [
    'detaches an instance and undoes it',
    async (guest, k, step) => {
      guest.select([k.inst])
      guest.detachInstance()
      await step()
      guest.undoAction()
    }
  ],
  [
    'swaps an instance to another component',
    (guest, k) => {
      expect(guest.swapInstances([k.inst], k.other.id)).toEqual([k.inst])
    }
  ],
  [
    "overrides an instance's text and fill",
    (guest, k) => {
      guest.updateNodeWithUndo(inside(guest, k.inst, 'Title'), { text: 'Mine' })
      guest.updateNodeWithUndo(inside(guest, k.inst, 'Body'), { fills: [RED] })
      expect(guest.graph.getNode(inside(guest, k.inst, 'Title'))?.text).toBe('Mine')
    }
  ],
  [
    'overrides an instance and resets it',
    async (guest, k, step) => {
      guest.updateNodeWithUndo(inside(guest, k.inst, 'Title'), { text: 'Mine' })
      await step()
      guest.select([k.inst])
      guest.resetInstanceChanges()
    }
  ],
  [
    'combines components as variants',
    async (guest, k, step) => {
      guest.select([k.card.id, k.other.id])
      guest.createComponentSetFromComponents()
      await step()
      expect(guest.graph.getNode(selected(guest)[0])?.type).toBe('COMPONENT_SET')
    }
  ],
  [
    'moves a layer into a component and out again',
    async (guest, k, step) => {
      guest.reparentNodes([k.loose], k.card.id)
      await step()
      expect(guest.graph.getNode(k.loose)?.parentId).toBe(k.card.id)
      guest.reparentNodes([k.loose], k.frame)
    }
  ],
  [
    "moves a component's own layer out of it",
    (guest, k) => {
      guest.reparentNodes([k.card.body], k.frame)
    }
  ],
  [
    'deletes a layer of a component that has instances',
    (guest, k) => {
      guest.select([k.card.body])
      guest.deleteSelected()
    }
  ],
  [
    'deletes a component that has instances',
    (guest, k) => {
      guest.select([k.card.id])
      guest.deleteSelected()
    }
  ],
  [
    'deletes a layer of a component and undoes it',
    async (guest, k, step) => {
      guest.select([k.card.body])
      guest.deleteSelected()
      await step()
      guest.undoAction()
    }
  ],
  [
    'deletes a component with instances and undoes it',
    async (guest, k, step) => {
      guest.select([k.card.id])
      guest.deleteSelected()
      await step()
      guest.undoAction()
    }
  ],
  [
    'deletes an instance and undoes it',
    async (guest, k, step) => {
      guest.select([k.inst])
      guest.deleteSelected()
      await step()
      guest.undoAction()
    }
  ],
  [
    'creates a colour style and applies it',
    async (guest, k, step) => {
      guest.updateNodeWithUndo(k.loose, { fills: [RED] })
      const style = guest.createStyle({
        kind: 'fill',
        name: 'Brand',
        fromNodeId: k.loose,
        applyTo: [k.loose]
      })
      await step()
      guest.applyStyle('fill', [k.card.body], expectDefined(style, 'style'))
    }
  ],
  [
    'creates a text style and applies it',
    async (guest, k, step) => {
      const style = guest.createStyle({
        kind: 'text',
        name: 'Heading',
        fromNodeId: k.card.title,
        applyTo: [k.card.title]
      })
      await step()
      guest.applyStyle('text', [k.mixed], expectDefined(style, 'style'))
    }
  ],
  [
    'creates a variable, binds it, changes it and deletes it',
    async (guest, k, step) => {
      guest.addCollection({
        id: 'collection:theme',
        name: 'Theme',
        modes: [{ modeId: 'mode:light', name: 'Light' }],
        defaultModeId: 'mode:light',
        variableIds: []
      })
      guest.addVariable({
        id: 'variable:brand',
        name: 'brand',
        type: 'COLOR',
        collectionId: 'collection:theme',
        valuesByMode: { 'mode:light': RED.color },
        description: '',
        hiddenFromPublishing: false
      })
      await step()
      guest.updateNodeWithUndo(k.loose, { fills: [RED] })
      guest.updateNodeWithUndo(k.card.body, { fills: [RED] })
      guest.bindVariable(k.loose, 'fills/0/color', 'variable:brand')
      guest.bindVariable(k.card.body, 'fills/0/color', 'variable:brand')
      await step()
      guest.updateVariableValue('variable:brand', 'mode:light', { r: 0, g: 0, b: 1, a: 1 })
      await step()
      guest.removeVariable('variable:brand')
    }
  ],
  [
    'adds an annotation and a measurement',
    async (guest, k, step) => {
      guest.addAnnotation(k.loose, { text: 'Note', properties: [], categoryId: null })
      await step()
      const id = guest.addMeasurement(
        { nodeId: k.frame, side: 'RIGHT' },
        { nodeId: k.loose, side: 'LEFT' }
      )
      expect(id).toBeTruthy()
    }
  ]
]

describe('an honest guest of a hosted board', () => {
  test.each(edits)('%s', async (_name, edit) => {
    const board = await shared(kit)
    await edit(board.guest, board.made, board.settle)
    await board.sound()
  })
})

const fixtures = ['slots', 'variable-override-precedence']

/** Opens a saved file in the host's editor, so that its layers carry what the file kept. */
async function opened(name: string, store: EditorStore) {
  const bytes = await Bun.file(`${import.meta.dir}/../../../../fixtures/${name}.fig`).arrayBuffer()
  const graph = await parseFigFile(bytes)
  populateAllFigPages(graph)
  store.replaceGraph(graph)
  const all = [...store.graph.getAllNodes()]
  const within = (node: SceneNode, types: string[]) =>
    node.parentId !== null && store.graph.closest(node.parentId, (n) => types.includes(n.type))
  const texted = (node: SceneNode): boolean =>
    store.graph.getChildren(node.id).some((child) => child.type === 'TEXT' || texted(child))
  // An instance of a component with a text, placed outside other components and instances.
  const instance = expectDefined(
    all.find((node) => {
      if (node.type !== 'INSTANCE' || !node.componentId) return false
      if (within(node, ['COMPONENT', 'INSTANCE', 'COMPONENT_SET'])) return false
      const main = store.graph.getNode(node.componentId)
      return main?.type === 'COMPONENT' && texted(main)
    }),
    'instance'
  )
  const component = expectDefined(store.graph.getNode(instance.componentId ?? ''), 'component')
  const layer = expectDefined(
    store.graph.getChildren(component.id).find((node) => node.type === 'TEXT' || texted(node)),
    'layer'
  )
  const another = expectDefined(
    all.find((node) => node.type === 'COMPONENT' && node.id !== component.id && texted(node)),
    'another component'
  )
  const page = expectDefined(store.graph.pageOf(instance.id), 'page')
  store.state.currentPageId = page
  return { component: component.id, layer: layer.id, instance: instance.id, another: another.id }
}

type Opened = Awaited<ReturnType<typeof opened>>

const onFile: [string, (guest: EditorStore, o: Opened, step: () => Promise<void>) => unknown][] = [
  ['changes nothing but its marks', () => undefined],
  [
    'creates an instance',
    (guest, o) => {
      expect(guest.createInstanceFromComponent(o.component)).toBeTruthy()
    }
  ],
  [
    'duplicates a component',
    (guest, o) => {
      guest.select([o.component])
      guest.duplicateSelected()
    }
  ],
  [
    'duplicates an instance',
    (guest, o) => {
      guest.select([o.instance])
      guest.duplicateSelected()
    }
  ],
  ['copies and pastes a component', (guest, o) => copyPaste(guest, o.component)],
  ['copies and pastes an instance', (guest, o) => copyPaste(guest, o.instance)],
  [
    'detaches an instance',
    (guest, o) => {
      guest.select([o.instance])
      guest.detachInstance()
    }
  ],
  [
    'swaps an instance',
    (guest, o) => {
      expect(guest.swapInstances([o.instance], o.another)).toEqual([o.instance])
    }
  ],
  [
    "overrides an instance's text and fill",
    (guest, o) => {
      const find = (id: string): SceneNode | undefined => {
        for (const node of guest.graph.getChildren(id)) {
          const text = node.type === 'TEXT' ? node : find(node.id)
          if (text) return text
        }
        return undefined
      }
      const text = expectDefined(find(o.instance), 'text')
      // As typing does: a text of one's own no longer follows its variable.
      guest.unbindVariable(text.id, 'text')
      guest.updateNodeWithUndo(text.id, { text: 'Mine', fills: [RED] })
    }
  ],
  [
    'deletes a layer of a component and undoes it',
    async (guest, o, step) => {
      guest.select([o.layer])
      guest.deleteSelected()
      await step()
      guest.undoAction()
    }
  ],
  [
    'deletes a layer of a component',
    (guest, o) => {
      guest.select([o.layer])
      guest.deleteSelected()
    }
  ],
  [
    'deletes a component that has instances',
    (guest, o) => {
      guest.select([o.component])
      guest.deleteSelected()
    }
  ],
  [
    'combines components as variants',
    (guest, o) => {
      guest.select([o.component, o.another])
      guest.createComponentSetFromComponents()
    }
  ]
]

describe.each(fixtures)('an honest guest on a board opened from %s.fig', (file) => {
  test.each(onFile)('%s', async (_name, edit) => {
    const board = await shared((store) => opened(file, store))
    await edit(board.guest, board.made, board.settle)
    await board.sound()
  })
})

/**
 * As `board.sound`, but by the rule of the `honest/apart` tests: an instance of a component that is
 * gone may be a frame with the same contents.
 */
async function keptByFile(board: Awaited<ReturnType<typeof shared<unknown>>>) {
  await board.settle()
  await untilSynced(board.host)
  await board.settle()
  expect(stale(board.host.graph)).toEqual([])
  expect(board.refused).toEqual([])
  expect(held(board.guest.graph)).toEqual(held(board.host.graph))
  expect(lost(board.host.graph, await reopened(board.host.graph))).toEqual([])
}

describe('edits made before either side hears the other', () => {
  /** Both edit at once; neither has heard the other when both are done. */
  async function race(
    fill: (store: EditorStore) => Kit,
    host: (store: EditorStore, k: Kit) => void,
    guest: (store: EditorStore, k: Kit) => void,
    check?: typeof keptByFile
  ) {
    const board = await shared(fill)
    const before = held(board.guest.graph)
    host(board.host, board.made)
    expect(held(board.guest.graph)).toEqual(before)
    guest(board.guest, board.made)
    await (check ? check(board) : board.sound())
    return board
  }

  test('the host creates an instance while the guest deletes a layer of its component', async () => {
    await race(
      kit,
      (host, k) => {
        expect(host.createInstanceFromComponent(k.card.id)).toBeTruthy()
      },
      (guest, k) => {
        guest.select([k.card.body])
        guest.deleteSelected()
      },
      keptByFile
    )
  })

  test('the host deletes a component while the guest creates an instance of it', async () => {
    await race(
      kit,
      (host, k) => {
        host.select([k.other.id])
        host.deleteSelected()
      },
      (guest, k) => {
        expect(guest.createInstanceFromComponent(k.other.id)).toBeTruthy()
      },
      keptByFile
    )
  })

  test('each moves a layer so that together a component would hold itself', async () => {
    let inCard = ''
    let inOther = ''
    let atLoop: string[] = []
    const board = await race(
      (store) => {
        const made = kit(store)
        const page = store.state.currentPageId
        inCard = expectDefined(store.graph.createInstance(made.card.id, page, { y: 700 }), 'a').id
        inOther = expectDefined(store.graph.createInstance(made.other.id, page, { y: 800 }), 'b').id
        return made
      },
      (host, k) => {
        host.reparentNodes([inOther], k.card.id)
      },
      (guest, k) => {
        guest.reparentNodes([inCard], k.other.id)
      },
      async (b) => {
        await b.settle()
        expect(b.refused).toEqual([])
        expect(held(b.guest.graph)).toEqual(held(b.host.graph))
        const { card, other } = b.made as Kit
        const file = await reopened(b.host.graph)
        // Asserted at the end, so that a difference here does not hide what follows.
        atLoop = lostFromLoop(b.host.graph, file, [card.id, other.id])
        // Saving again, and saving what was reopened, adds no layers.
        const again = await reopened(b.host.graph)
        expect([again.nodes.size, (await reopened(again)).nodes.size]).toEqual([
          file.nodes.size,
          file.nodes.size
        ])
      }
    )
    // Each move was fair, so nobody is turned away for the loop; editing goes on beside it.
    const { card, other, inst } = board.made
    const sizes: number[] = []
    for (const [store, id] of [
      [board.host, card.id],
      [board.guest, other.id],
      [board.host, card.id],
      [board.guest, other.id]
    ] as const) {
      store.updateNodeWithUndo(id, { width: 200 + sizes.length })
      await board.settle()
      sizes.push(board.host.graph.nodes.size)
    }
    expect(new Set(sizes).size).toBe(1)
    // With the layer moved back out there is no loop, so every instance is saved as one again.
    board.guest.reparentNodes([inCard], board.page)
    await board.sound()
    board.guest.select([inCard])
    board.guest.deleteSelected()
    await board.settle()
    board.host.updateNodeWithUndo(card.body, { fills: [RED] })
    await board.settle()
    const copied = board.guest.graph.getChildren(inst).find((node) => node.name === 'Body')
    expect(copied?.fills[0].color).toEqual(RED.color)
    await board.sound()
    expect(atLoop).toEqual([])
  })

  test('the guest detaches an instance while the host swaps it', async () => {
    await race(
      kit,
      (host, k) => {
        host.swapInstances([k.inst], k.other.id)
      },
      (guest, k) => {
        guest.select([k.inst])
        guest.detachInstance()
      }
    )
  })
})
