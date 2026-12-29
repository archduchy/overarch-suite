import { describe, expect, test } from 'bun:test'

import {
  exportAnnotationCategories,
  exportAnnotations,
  exportMeasurements,
  importAnnotationCategories,
  importAnnotations,
  importMeasurements
} from '@open-pencil/fig/node-change'
import { SceneGraph } from '@open-pencil/scene-graph'

const guid = (localID: number, sessionID = 1) => ({ sessionID, localID })

describe('Figma annotations', () => {
  test('reads and writes text, properties, category, rich text and offset', () => {
    const saved = [
      {
        label: 'Sticky on scroll',
        labelV2: '{"rich":1}',
        properties: [{ type: 'WIDTH' }, { type: 'FILL' }, { type: 'STACK_PADDING' }],
        categoryId: guid(3, 58274),
        offset: { x: 4, y: 8 }
      }
    ]
    const read = importAnnotations(saved)
    expect(read).toEqual([
      {
        text: 'Sticky on scroll',
        properties: ['width', 'fills', 'padding'],
        categoryId: '58274:3',
        figRichText: '{"rich":1}',
        figOffset: { x: 4, y: 8 }
      }
    ])
    const written: unknown = exportAnnotations(read)
    expect(written).toEqual(saved)
  })

  test('leaves out what it cannot read', () => {
    expect(importAnnotations('nothing')).toEqual([])
    expect(
      importAnnotations([
        { label: 'Kept', properties: [{ type: 'FROM_THE_FUTURE' }, { type: 'OPACITY' }] },
        null
      ])
    ).toEqual([{ text: 'Kept', properties: ['opacity'], categoryId: null }])
  })

  test('keeps preset and custom categories', () => {
    const categories = importAnnotationCategories({
      version: 3,
      items: [
        { id: guid(0), preset: 'DEVELOPMENT' },
        { id: guid(9), preset: 'NONE', custom: { color: 'TEAL', label: 'Motion' } }
      ]
    })
    expect(categories).toEqual([
      { id: '1:0', preset: 'DEVELOPMENT' },
      { id: '1:9', preset: null, label: 'Motion', color: 'TEAL' }
    ])
    expect(importAnnotationCategories(exportAnnotationCategories(categories))).toEqual(categories)
  })
})

describe('Figma measurements', () => {
  const saved = {
    id: guid(7),
    fromNode: guid(10),
    toNode: guid(11),
    fromNodeSide: 'RIGHT',
    toSameSide: false,
    innerOffsetRelative: 0.5,
    outerOffsetFixed: 0,
    toNodeStablePath: { guids: [guid(11)] }
  }
  const layerOf = (id: string) => (id === '1:10' ? '900:1' : undefined)

  test('names layers by the ids they were given, and keeps the GUID of one that is missing', () => {
    const [read] = importMeasurements([saved], new SceneGraph(), layerOf)
    expect(read).toEqual({
      id: '1:7',
      start: { nodeId: '900:1', side: 'RIGHT' },
      end: { nodeId: '1:11', side: 'LEFT' },
      offset: { type: 'INNER', relative: 0.5 },
      freeText: '',
      figEndPath: ['1:11']
    })
    const guidOfLayer = (id: string) => (id === '900:1' ? guid(10) : undefined)
    const written: unknown = exportMeasurements([read], guidOfLayer)
    expect(written).toEqual([saved])
  })

  test('reads an outer offset and the same side', () => {
    const [read] = importMeasurements(
      [{ ...saved, toSameSide: true, innerOffsetRelative: 0, outerOffsetFixed: -12 }],
      new SceneGraph(),
      layerOf
    )
    expect(read.end.side).toBe('RIGHT')
    expect(read.offset).toEqual({ type: 'OUTER', fixed: -12 })
  })
})
