import { describe, expect, test } from 'bun:test'

import { fields, guestOf, inFile, mapOf, nested, part, thread } from '#collab-tests/hosting/edits'
import { documentOf, editorOf, setField } from '#collab-tests/hosting/layers'
import { heldLayers } from '#collab/hosting/gate/held'
import { isPlainData, LAYER_FIELDS } from '#collab/hosting/gate/values'
import { decodeNodeFromYjs } from '#collab/node/codec'
import { isPlainObject } from 'es-toolkit'
import * as Y from 'yjs'

import type { SceneNode } from '@open-pencil/scene-graph'
import { cloneNodeProps } from '@open-pencil/scene-graph/copy'
import { createDefaultNode } from '@open-pencil/scene-graph/node-defaults'

const BLACK = { r: 0, g: 0, b: 0, a: 1 }
const NOTE_AT = '2026-01-01T00:00:00.000Z'

const run = (style: object) => [{ start: 0, length: 1, style }]
const end = (nodeId: unknown, side: unknown = 'TOP') => ({ nodeId, side })
const measurement = (extra: object = {}) => ({
  id: 'm',
  start: end('box'),
  end: end('box', 'LEFT'),
  offset: { type: 'INNER', relative: 0.5 },
  freeText: '',
  ...extra
})
const definition = (extra: object = {}) => ({
  id: '1:2',
  name: 'Icon',
  type: 'INSTANCE_SWAP',
  defaultValue: '',
  ...extra
})
const slots = {
  allowPreferredValuesOnly: false,
  displayEmptyByDefault: true,
  stretchChildOnInsert: false
}
const fill = { type: 'SOLID', color: BLACK, opacity: 1, visible: true }
const stroke = { ...fill, weight: 1, align: 'INSIDE' }
const effect = {
  type: 'DROP_SHADOW',
  color: BLACK,
  offset: { x: 0, y: 0 },
  radius: 1,
  spread: 0,
  visible: true
}
const easing = { easing: 'LINEAR' }

/** For each field, a value of the right shape and ones that are wrong in one place. */
const FIELDS: [field: string, right: unknown, ...wrong: unknown[]][] = [
  [
    'styleRuns',
    run({
      fontWeight: 700,
      fontStyle: null,
      textStyleId: '1:2',
      fontVariations: [{ axis: 'wght', value: 5 }],
      fontFeatures: [{ tag: 'liga', enabled: false }],
      hyperlink: { type: 'URL', value: 'https://a.example' },
      lineHeight: null,
      boundVariables: { fontSize: 'v' }
    }),
    run({ fontStyle: 4 }),
    run({ textStyleId: { guid: 1 } }),
    run({ fontVariations: { wght: 5 } }),
    run({ fontVariations: [{ axis: 'wght', value: 'bold' }] }),
    run({ fontFeatures: ['liga'] }),
    run({ fontFeatures: [{ tag: 1, enabled: true }] }),
    run({ textCase: 7 }),
    run({ textDecorationThickness: '1' }),
    run({ boundVariables: { fontSize: 1 } }),
    run({ hyperlink: 'https://a.example' })
  ],
  [
    'measurements',
    [measurement(), measurement({ offset: { type: 'OUTER', fixed: 4 }, figEndPath: ['1:2'] })],
    [measurement({ start: null })],
    [measurement({ start: end(5) })],
    [measurement({ end: end('box', 'MIDDLE') })],
    [measurement({ offset: { type: 'INNER', fixed: 4 } })],
    [measurement({ offset: 4 })],
    [measurement({ freeText: null })],
    [measurement({ figEndPath: [1] })]
  ],
  [
    'componentPropertyDefinitions',
    [definition({ preferredValues: ['1:2'], variantOptions: ['a'], slotSettings: slots })],
    [definition({ type: 'ODD' })],
    [definition({ id: 5 })],
    [definition({ defaultValue: true })],
    [definition({ preferredValues: [{ key: 'x', type: 'COMPONENT' }] })],
    [definition({ preferredValues: 'x' })],
    [definition({ variantOptions: [1] })],
    [definition({ slotSettings: { ...slots, minChildren: 'none' } })]
  ],
  ['componentPropertyReferences', [{ propertyId: 'a', field: 'VISIBLE' }], [{ propertyId: 1 }]],
  ['componentPropertyAssignments', { a: 'b' }, { a: 1 }, [{ id: 'a' }]],
  ['componentPropertyValues', { a: 'b' }, { a: {} }],
  ['variantPropSpecs', [{ propDefId: 'a', value: 'b' }], [{ propDefId: 'a' }]],
  ['fills', [fill], [{ ...fill, blendMode: 5 }], [{ ...fill, filters: { contrast: 'high' } }]],
  [
    'strokes',
    [stroke],
    [{ ...stroke, dashPattern: [null] }],
    [{ ...stroke, dashPattern: 4 }],
    [{ ...stroke, cap: 1 }]
  ],
  [
    'effects',
    [
      effect,
      { ...effect, noise: { noiseType: 'MONOTONE', noiseSize: { x: 1, y: 1 }, density: 1 } }
    ],
    [{ ...effect, noise: { noiseType: 'MONOTONE' } }],
    [{ ...effect, glass: 1 }],
    [{ ...effect, texture: { noiseSize: 1, clipToShape: true } }]
  ],
  ['guides', [{ id: 'g', axis: 'x', position: 1 }], [{ id: 'g', axis: 'z', position: 1 }]],
  ['layoutGrids', [{ pattern: 'COLUMNS', count: null }], [{ pattern: 'COLUMNS', offset: 'far' }]],
  ['fontFeatures', [{ tag: 'liga', enabled: true }], [{ tag: 'liga', enabled: 1 }]],
  [
    'textParagraphs',
    [{ listType: 'PLAIN', indentation: 0, checked: true }],
    [{ listType: 'PLAIN', indentation: 0, checked: 1 }]
  ],
  [
    'exportSettings',
    [{ scale: 1, format: 'PNG', size: { type: 'WIDTH', value: 9 } }],
    [{ scale: 1, format: 'PNG', size: 9 }],
    [{ scale: 1, format: 'PNG', contentsOnly: 'no' }]
  ],
  [
    'slide',
    { skipped: false, notes: '\n'.repeat(40_000), transition: null },
    { skipped: false, notes: '\n'.repeat(60_000), transition: null },
    { skipped: false, notes: 'a'.repeat(1_000_001), transition: null },
    { skipped: false, notes: '', transition: {} },
    { skipped: 0, notes: '', transition: null }
  ],
  [
    'animation',
    { style: 'FADE', phase: 'IN', trigger: 'ON_CLICK', duration: 1, easing, order: 0 },
    { style: 'FADE', phase: 'IN', trigger: 'ON_CLICK', duration: 1, easing: 'LINEAR', order: 0 }
  ],
  [
    'overlaySettings',
    { position: 'CENTER', closeOnClickOutside: true, background: null },
    { position: 'CENTER', closeOnClickOutside: true, background: 'black' }
  ],
  ['flowStart', { name: 'Flow', description: '' }, { name: 'Flow', description: '', position: 1 }],
  ['annotationCategories', [{ id: 'c', preset: 'DEVELOPMENT' }], [{ id: 'c', preset: null }]],
  ['relativeWidth', { percent: 50, basis: 'PARENT' }, { percent: '50%', basis: 'PARENT' }],
  ['targetAspectRatio', { x: 1, y: 2 }, { x: 1 }],
  ['derivedLayout', { x: 1 }, { x: 'left' }],
  ['connectorCurveHandles', [BLACK, BLACK].map(() => ({ x: 0, y: 0 })), [{ x: 0, y: 0 }]],
  ['connectorLabelPosition', { section: 'MIDDLE', offset: 1, offAxis: 'NONE' }, { section: 1 }],
  [
    'connectorControlPoints',
    [{ position: { x: 0, y: 0 }, direction: 'LEFT' }],
    [{ position: 1, direction: 'LEFT' }]
  ],
  ['variableModes', { c: 'm' }, { c: 1 }],
  ['variableBindingScales', { width: 2 }, { width: '2' }],
  [
    'librarySource',
    {
      identity: { libraryId: 'l', assetKey: 'a', revisionId: 'r' },
      sourceNodeId: null,
      readOnly: true
    },
    { identity: 'l', sourceNodeId: null, readOnly: true }
  ],
  [
    'motionPresets',
    [{ kind: 'opacity', settings: { a: 1 }, offset: 0 }],
    [{ kind: 'opacity', settings: { a: [1] }, offset: 0 }]
  ],
  ['derivedTextGlyphs', [{ x: 1, y: 2, fontSize: 9 }], [{ x: '1', y: 2, fontSize: 9 }]]
]

const document = () => documentOf({ box: ['RECTANGLE', 'page'], other: ['RECTANGLE', 'page'] })

describe('the shape of what a layer holds', () => {
  test.each(FIELDS)('is checked in %s', (field, right, ...wrong) => {
    const ydoc = document()
    const sam = editorOf(ydoc)
    expect(sam.send((doc) => setField(doc, 'box', field, right))).toBeNull()
    for (const value of wrong) {
      const why = editorOf(ydoc).send((doc) => setField(doc, 'box', field, value))
      expect(why, JSON.stringify(value)).toBeString()
    }
  })

  test('may stay odd where the document holds it already', () => {
    const ydoc = document()
    const odd = measurement({ start: end('box', 'MIDDLE') })
    setField(ydoc, 'box', 'measurements', [odd])
    const sam = editorOf(ydoc)
    const change = (doc: Y.Doc) => setField(doc, 'box', 'measurements', [odd, measurement()])
    expect(sam.send(change)).toBeNull()
  })
})

const variable = (doc: Y.Doc, extra: Record<string, unknown> = {}) => {
  const map = mapOf({ id: 'v', name: 'V', type: 'FLOAT', collectionId: 'c', ...extra })
  map.set('valuesByMode', mapOf({ m: 1 }))
  part(doc, 'variables').set('v', map)
}
const collection = (doc: Y.Doc, extra: Record<string, unknown> = {}) =>
  part(doc, 'collections').set(
    'c',
    mapOf({
      id: 'c',
      name: 'C',
      defaultModeId: 'm',
      modes: [{ modeId: 'm', name: 'M' }],
      variableIds: [],
      ...extra
    })
  )

describe('the shape of records', () => {
  test('is checked in variables and collections', () => {
    const wrongVariables = [
      { description: 5 },
      { hiddenFromPublishing: 'yes' },
      { scopes: 'ALL' },
      { scopes: [1] },
      { codeSyntax: { WEB: 1 } },
      { expressions: { m: 'calc(1px)' } },
      { unit: 1 },
      { deleted: 'yes' },
      { pluginData: [{ key: 'x' }] }
    ]
    for (const extra of wrongVariables)
      expect(editorOf(document()).send((doc) => variable(doc, extra))).toBeString()
    const wrongCollections = [
      { modeAttribute: 1 },
      { deleted: 1 },
      { modes: [{ modeId: 'm', name: 'M', condition: 1 }] },
      { variableIds: [1] }
    ]
    for (const extra of wrongCollections)
      expect(editorOf(document()).send((doc) => collection(doc, extra))).toBeString()
    const sam = editorOf(document())
    const full = {
      description: '',
      hiddenFromPublishing: false,
      scopes: ['ALL_SCOPES'],
      codeSyntax: { WEB: '--x' },
      expressions: { m: { css: 'calc(1px)', resolved: 1 } },
      unit: 'px',
      pluginData: [{ pluginId: 'p', key: 'k', value: 'v' }]
    }
    expect(sam.send((doc) => variable(doc, full))).toBeNull()
    const mode = { modeId: 'm', name: 'M', condition: '.dark', sortPosition: 'a' }
    expect(sam.send((doc) => collection(doc, { modes: [mode] }))).toBeNull()
  })

  test('is checked in comments', () => {
    const reply = { id: 'r', author: 'Sam', text: 'Yes', createdAt: NOTE_AT }
    const send = (extra: object, answer: object = {}) =>
      editorOf(document()).send((doc) => {
        const made = thread('t', 'Sam', { ...extra })
        part(doc, 'commentThreads').set('t', made)
        nested(made, 'replies').set('r', { ...reply, ...answer })
      })
    expect(send({ authorColor: BLACK }, { authorColor: BLACK, agent: 'Bot' })).toBeNull()
    expect(send({ authorColor: { r: 0 } })).toBeString()
    expect(send({}, { authorColor: 'red' })).toBeString()
    expect(send({}, { agent: 1 })).toBeString()
  })
})

describe('odd ways to write a value', () => {
  test('names of an object’s inner workings are no names of layers, fields, or modes', () => {
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      const changes: ((doc: Y.Doc) => void)[] = [
        (doc) => part(doc, 'nodes').set(name, mapOf({ id: name, type: 'FRAME' })),
        (doc) => setField(doc, 'box', name, 1),
        (doc) => nested(fields(doc, 'nodes', 'box'), 'parents').set(name, 5),
        (doc) => part(doc, 'variables').set(name, mapOf({ id: name, name: 'x' })),
        (doc) => setField(doc, 'box', 'fills', [{ ...fill, ...JSON.parse(`{"${name}":{"x":1}}`) }])
      ]
      for (const change of changes) expect(editorOf(document()).send(change)).toBeString()
    }
  })

  test('shared types are no plain values', () => {
    const made = [() => new Y.Map<unknown>(), () => new Y.Array<unknown>(), () => new Y.Text('x')]
    for (const make of made) {
      for (const field of ['fills', 'name', 'type', 'componentId', 'source', 'sharedStyleType']) {
        const change = (doc: Y.Doc) => setField(doc, 'box', field, make())
        expect(editorOf(document()).send(change)).toBeString()
      }
      const value = (doc: Y.Doc) => {
        variable(doc)
        nested(fields(doc, 'variables', 'v'), 'valuesByMode').set('m', make())
      }
      expect(editorOf(document()).send(value)).toBeString()
    }
  })

  test('nothing a rule throws on reaches the host', () => {
    const ydoc = document()
    const sam = guestOf(ydoc)
    const update = sam.edit((doc) => setField(doc, 'box', 'type', 'STAR'))
    const held = heldLayers(ydoc)
    const { get } = held
    held.get = () => {
      throw new Error('A fault in a rule')
    }
    expect(sam.judge(update)).toMatchObject({ kind: 'refused' })
    held.get = get
    expect(sam.judge(update)).toMatchObject({ kind: 'taken' })
  })
})

/** Every value that has something odd in one place of `value`. */
function* withOdd(value: unknown): Iterable<unknown> {
  yield* [null, 4, -1, 'x', true, {}, [], [4], [null], [{}], { x: null }]
  if (Array.isArray(value)) {
    for (const [at, item] of value.entries())
      for (const odd of withOdd(item)) yield value.with(at, odd)
  } else if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value))
      for (const odd of withOdd(item)) yield { ...value, [key]: odd }
  }
}

/** Fields the graph copies part by part, with every part a layer may have. */
const FULL: [field: string, value: unknown][] = [
  [
    'fills',
    [
      {
        ...fill,
        gradientStops: [{ color: BLACK, position: 0 }],
        gradientTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        imageTransform: { m00: 1, m01: 0, m02: 0, m10: 0, m11: 1, m12: 0 },
        filters: { contrast: 1 },
        videoPlayback: { loop: true },
        videoTimeline: { volume: 1 },
        patternSpacing: { x: 1, y: 1 },
        noiseSize: { x: 1, y: 1 },
        customEffectAssetRef: { key: 'k' },
        componentPropAssignments: [{ a: 1 }]
      }
    ]
  ],
  ['strokes', [{ ...stroke, dashPattern: [1, 2] }]],
  [
    'effects',
    [
      {
        ...effect,
        progressive: { startRadius: 1, startOffset: { x: 0, y: 0 }, endOffset: { x: 1, y: 1 } }
      }
    ]
  ],
  ['dashPattern', [1, 2]],
  [
    'vectorNetwork',
    {
      vertices: [{ x: 0, y: 0 }],
      segments: [{ start: 0, end: 0, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }],
      regions: [{ windingRule: 'NONZERO', loops: [[0]], fills: [fill], fillStyleId: null }]
    }
  ],
  ['fillGeometry', [{ windingRule: 'NONZERO', commandsBlob: new Uint8Array([0]) }]],
  ['derivedTextGlyphs', [{ x: 1, commandsBlob: new Uint8Array([0]), emojiCodePoints: [1] }]],
  ['connectorStart', { nodeId: 'box', magnet: 'AUTO', position: { x: 0, y: 0 } }],
  ['gridTemplateColumns', [{ sizing: 'FIXED', value: 1 }]],
  ['variableWidthPoints', [{ position: 0, ascent: 1, descent: 1, segmentId: 0 }]],
  ['pluginData', [{ pluginId: 'p', key: 'k', value: 'v' }]],
  ['symbolLinks', [{ uri: 'https://a.example', displayName: 'A' }]],
  ['letterSpacing', { value: 1, unit: 'PIXELS' }],
  ['lineHeight', { value: 1, unit: 'PIXELS' }],
  ['arcData', { startingAngle: 0, endingAngle: 1, innerRadius: 0 }],
  ['textPathBox', { x: 0, y: 0, width: 1, height: 1 }],
  ['gridPosition', { column: 1, row: 1, columnSpan: 1, rowSpan: 1 }],
  ['source', inFile({ symbolOverrides: [{ a: 1 }], layout: { stackSpacing: 1 } })],
  ...FIELDS.map(([field, right]): [string, unknown] => [field, right])
]

test('whatever a layer may hold can be read and copied', () => {
  let taken = 0
  for (const [field, value] of FULL) {
    const check = LAYER_FIELDS.get(field)
    expect(check?.(value, undefined), field).toBeNull()
    for (const odd of withOdd(value)) {
      if (!isPlainData(odd) || check?.(odd, undefined) !== null) continue
      taken++
      const layer = mapOf({ id: 'box', type: 'RECTANGLE', [field]: odd })
      new Y.Doc().getMap('nodes').set('box', layer)
      const read = { ...createDefaultNode(() => 'box', 'RECTANGLE'), ...decodeNodeFromYjs(layer) }
      const copy = () => cloneNodeProps(cloneNodeProps(read, null) as SceneNode, 'card')
      expect(copy, `${field}: ${JSON.stringify(odd)}`).not.toThrow()
    }
  }
  expect(taken).toBeGreaterThan(300)
})
