import { describe, expect, test } from 'bun:test'

import { SceneGraph, type SceneNode } from '@open-pencil/scene-graph'

import { layoutExtras } from '@/app/editor/simple/layout'

function used(changes: Partial<SceneNode> = {}) {
  const graph = new SceneGraph()
  const node = graph.createNode('FRAME', graph.getPages()[0].id)
  const extras = layoutExtras({ ...node, layoutMode: 'HORIZONTAL', ...changes })
  return Object.entries(extras).flatMap(([name, inUse]) => (inUse ? [name] : []))
}

const all = (value: number) => ({
  paddingTop: value,
  paddingRight: value,
  paddingBottom: value,
  paddingLeft: value
})

describe('what an auto layout uses beyond the simple section', () => {
  test('is nothing for a direction, one space between, one around, and a place', () => {
    expect(used()).toEqual([])
    expect(
      used({ itemSpacing: 12, ...all(16), primaryAxisAlign: 'CENTER', counterAxisAlign: 'MAX' })
    ).toEqual([])
  })

  test('is as many spaces around as differ', () => {
    expect(used({ ...all(16), paddingLeft: 8, paddingRight: 8 })).toEqual(['twoPaddings'])
    expect(used({ ...all(16), paddingBottom: 8 })).toEqual(['fourPaddings'])
    expect(used({ ...all(16), boundVariables: { paddingTop: 'variable' } })).toEqual([
      'fourPaddings'
    ])
  })

  test('is each thing that only the full section has', () => {
    expect(used({ clipsContent: true })).toEqual(['clips'])
    expect(used({ layoutDirection: 'LTR' })).toEqual(['readingDirection'])
    expect(used({ layoutWrap: 'WRAP' })).toEqual(['wrap'])
    expect(used({ primaryAxisAlign: 'SPACE_BETWEEN' })).toEqual(['spread'])
    expect(used({ strokesIncludedInLayout: true })).toEqual(['settings'])
    expect(used({ itemReverseZIndex: true })).toEqual(['settings'])
    expect(used({ counterAxisAlign: 'BASELINE' })).toEqual(['settings'])
  })
})
