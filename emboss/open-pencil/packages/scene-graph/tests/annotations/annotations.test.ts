import { describe, expect, test } from 'bun:test'

import { SceneGraph } from '@open-pencil/scene-graph'
import {
  annotatableProperties,
  annotatedLayersOnPage,
  annotationPropertyValue,
  annotationTarget,
  canAnnotate,
  measurementLine,
  measurementOffsetAt,
  nearestSide,
  type LayerMeasurement
} from '@open-pencil/scene-graph/annotations'

function setup() {
  const graph = new SceneGraph()
  return { graph, pageId: graph.getPages()[0].id }
}

describe('annotations on layers', () => {
  test('finds the annotated layers of a page as they change', () => {
    const { graph, pageId } = setup()
    const frame = graph.createNode('FRAME', pageId)
    expect(annotatedLayersOnPage(graph, pageId)).toEqual([])
    const note = { text: 'Hi', properties: [], categoryId: null }
    graph.updateNode(frame.id, { annotations: [note] })
    expect(annotatedLayersOnPage(graph, pageId).map((node) => node.id)).toEqual([frame.id])
    const other = graph.addPage('Other')
    expect(annotatedLayersOnPage(graph, other.id)).toEqual([])
    graph.updateNode(frame.id, { annotations: [] })
    expect(annotatedLayersOnPage(graph, pageId)).toEqual([])
  })

  test('an instance does not take its component’s notes, and its copies hold none', () => {
    const { graph, pageId } = setup()
    const component = graph.createNode('COMPONENT', pageId, {
      annotations: [{ text: 'Main', properties: [], categoryId: null }]
    })
    graph.createNode('RECTANGLE', component.id, {
      annotations: [{ text: 'Inside', properties: [], categoryId: null }]
    })
    const instance = graph.createInstance(component.id, pageId)
    if (!instance) throw new Error('no instance')
    const copy = graph.getChildren(instance.id)[0]
    expect(instance.annotations).toEqual([])
    expect(copy.annotations).toEqual([])
    expect(canAnnotate(graph, copy)).toBe(false)
    expect(annotationTarget(graph, copy.id)?.id).toBe(instance.id)
  })

  test('refuses pages, groups and sections, as Figma does', () => {
    const { graph, pageId } = setup()
    const section = graph.createNode('SECTION', pageId)
    expect(canAnnotate(graph, section)).toBe(false)
    expect(annotationTarget(graph, pageId)).toBeUndefined()
  })

  test('shows a layer’s values now, and offers only the ones it has', () => {
    const { graph, pageId } = setup()
    const frame = graph.createNode('FRAME', pageId, {
      width: 120.456,
      layoutMode: 'VERTICAL',
      paddingTop: 8,
      paddingBottom: 8,
      paddingLeft: 16,
      paddingRight: 16
    })
    expect(annotationPropertyValue(graph, frame, 'width')).toBe('120.46')
    expect(annotationPropertyValue(graph, frame, 'padding')).toBe('8 16')
    expect(annotationPropertyValue(graph, frame, 'fontSize')).toBeNull()
    const offered = annotatableProperties(graph, frame)
    expect(offered).toContain('itemSpacing')
    expect(offered).not.toContain('gridRowCount')
  })
})

describe('measurements between edges', () => {
  function measured(offset: LayerMeasurement['offset']) {
    const { graph, pageId } = setup()
    const a = graph.createNode('RECTANGLE', pageId, { x: 0, y: 0, width: 100, height: 100 })
    const b = graph.createNode('RECTANGLE', pageId, { x: 140, y: 60, width: 50, height: 20 })
    const measurement: LayerMeasurement = {
      id: '1:1',
      start: { nodeId: a.id, side: 'RIGHT' },
      end: { nodeId: b.id, side: 'LEFT' },
      offset,
      freeText: ''
    }
    return { graph, pageId, b, measurement }
  }

  test('runs from edge to edge and follows the layers', () => {
    const { graph, pageId, b, measurement } = measured({ type: 'INNER', relative: 0 })
    expect(measurementLine(graph, pageId, measurement)).toEqual({
      axis: 'x',
      from: 100,
      to: 140,
      cross: 50,
      distance: 40,
      extension: { at: 140, from: 50, to: 60 }
    })
    graph.updateNode(b.id, { x: 200 })
    expect(measurementLine(graph, pageId, measurement)?.distance).toBe(100)
    graph.deleteNode(b.id)
    expect(measurementLine(graph, pageId, measurement)).toBeNull()
  })

  test('an offset put at a point draws the line there', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 }
    for (const cross of [-20, 0, 70, 100, 130]) {
      const { graph, pageId, measurement } = measured(measurementOffsetAt(bounds, 'RIGHT', cross))
      expect(measurementLine(graph, pageId, measurement)?.cross).toBeCloseTo(cross)
    }
  })

  test('picks the side nearest a point', () => {
    const bounds = { x: 0, y: 0, width: 100, height: 40 }
    expect(nearestSide(bounds, 97, 20)).toBe('RIGHT')
    expect(nearestSide(bounds, 50, 3)).toBe('TOP')
  })
})
