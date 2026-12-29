import { describe, expect, test } from 'bun:test'

import { SceneGraph, type Fill, type SceneNode, type VideoPlayback } from '@open-pencil/scene-graph'
import {
  sharedStyleDetachPatch,
  sharedStylePatch,
  styleDetachmentChanges
} from '@open-pencil/scene-graph/shared-styles'

function styledText() {
  const graph = new SceneGraph()
  return graph.createNode('TEXT', graph.getPages()[0].id, {
    text: 'Label',
    textStyleId: 'style:text',
    fillStyleId: 'style:fill'
  })
}

// Live-verified in Figma: a text style gives the whole text its paragraph spacing, paragraph
// indent, and list spacing, and setting one on a styled text leaves the style.
describe('an edit to a text style field', () => {
  test.each(['paragraphSpacing', 'paragraphIndent', 'listSpacing'] as const)(
    'of %s leaves the text style and keeps the fill style',
    (field) => {
      expect(styleDetachmentChanges(styledText(), { [field]: 3 })).toEqual({
        [field]: 3,
        textStyleId: null
      })
    }
  )

  test('of leadingTrim leaves the text style and keeps the fill style', () => {
    expect(styleDetachmentChanges(styledText(), { leadingTrim: 'CAP_HEIGHT' })).toEqual({
      leadingTrim: 'CAP_HEIGHT',
      textStyleId: null
    })
  })

  test('that names the style too keeps it', () => {
    const changes = { fontSize: 20, textStyleId: 'style:other' }
    expect(styleDetachmentChanges(styledText(), changes)).toEqual(changes)
  })
})

test('a text taking a text style takes its leading trim', () => {
  const graph = new SceneGraph()
  const page = graph.getPages()[0].id
  const style = graph.createNode('TEXT', page, { leadingTrim: 'CAP_HEIGHT' })
  const target = graph.createNode('TEXT', page, { text: 'Label' })
  expect(sharedStylePatch(graph, 'text', target, 'style:text', style)).toMatchObject({
    leadingTrim: 'CAP_HEIGHT'
  })
})

describe('a paint style that plays a video', () => {
  const COLOR: Fill = {
    type: 'SOLID',
    color: { r: 0, g: 0, b: 0, a: 1 },
    opacity: 1,
    visible: true
  }
  const clip = (videoHash: string, videoPlayback?: VideoPlayback): Fill => ({
    ...COLOR,
    type: 'VIDEO',
    imageHash: 'poster',
    videoHash,
    ...(videoPlayback && { videoPlayback })
  })
  const own: VideoPlayback = { autoplay: false, loop: false, startTimeMs: 500 }

  function styled(kind: 'fill' | 'stroke', fields: Partial<SceneNode>): Partial<SceneNode> {
    const graph = new SceneGraph()
    const page = graph.getPages()[0].id
    const style = graph.createNode('RECTANGLE', page, {
      sharedStyleType: 'FILL',
      fills: [clip('new', { autoplay: true, muted: false })]
    })
    const layer = graph.createNode('RECTANGLE', page, fields)
    return sharedStylePatch(graph, kind, layer, 'S:clip,', style)
  }

  test('leaves how the layer plays its videos to the layer', () => {
    const { fills } = styled('fill', { fills: [clip('new', own)] })
    expect(fills).toEqual([clip('new', own)])
  })

  test('leaves it to the layer on its strokes too', () => {
    const { strokes } = styled('stroke', { fills: [clip('new', own)] })
    expect(strokes?.[0]).toMatchObject({ videoHash: 'new', videoPlayback: own })
  })

  test('does not cut another clip where the one before it was', () => {
    const { fills } = styled('fill', { fills: [clip('old', own)] })
    expect(fills?.[0].videoPlayback).toEqual({ autoplay: false, loop: false })
  })

  test('plays by default on a layer that had no video', () => {
    const { fills } = styled('fill', { fills: [COLOR] })
    expect(fills?.[0].videoHash).toBe('new')
    expect(fills?.[0]).not.toHaveProperty('videoPlayback')
  })

  test('taken off a layer leaves its videos as they play', () => {
    expect(sharedStyleDetachPatch('fill')).toEqual({ fillStyleId: null })
  })
})
