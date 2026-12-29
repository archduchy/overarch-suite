import { describe, expect, test } from 'bun:test'

import { effectScope, shallowRef } from 'vue'

import { createEditor } from '@open-pencil/core'
import { asDouble } from '@open-pencil/test-support/doubles'

import { filterCanvasFiles, useCanvasDrop } from '#vue/canvas/drop/use'

describe('canvas file drops', () => {
  test('keeps supported raster and SVG files in source order', () => {
    const svg = new File(['<svg/>'], 'mark.svg', { type: 'image/svg+xml' })
    const image = new File(['png'], 'photo.png', { type: 'image/png' })
    const text = new File(['text'], 'notes.txt', { type: 'text/plain' })

    expect(filterCanvasFiles([svg, text, image])).toEqual([svg, image])
  })

  test('keeps videos and GIFs', () => {
    const video = new File(['mp4'], 'clip.mp4', { type: 'video/mp4' })
    const webm = new File(['webm'], 'clip.webm', { type: 'video/webm' })
    const gif = new File(['gif'], 'spin.gif', { type: 'image/gif' })
    const other = new File(['avi'], 'clip.avi', { type: 'video/x-msvideo' })
    expect(filterCanvasFiles([video, other, webm, gif])).toEqual([video, webm, gif])
  })

  test('recognizes SVG filenames without MIME metadata', () => {
    const svg = new File(['<svg/>'], 'mark.SVG')
    expect(filterCanvasFiles([svg])).toEqual([svg])
  })
})

describe('dropping into an auto layout frame', () => {
  /** A column of two 100x40 layers at 100,100, and a canvas that drops land on. */
  function setup() {
    const editor = createEditor()
    const pageId = editor.state.currentPageId
    const column = editor.graph.createNode('FRAME', pageId, {
      x: 100,
      y: 100,
      width: 100,
      layoutMode: 'VERTICAL',
      primaryAxisSizing: 'HUG'
    })
    const [first, second] = [0, 1].map(() =>
      editor.graph.createNode('RECTANGLE', column.id, { width: 100, height: 40 })
    )
    editor.runLayoutForNode(column.id)
    const canvas = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 0, top: 0 })
    })
    const scope = effectScope()
    scope.run(() => useCanvasDrop(shallowRef(asDouble<HTMLCanvasElement>(canvas)), editor))
    const drop = (clientX: number, clientY: number, dataTransfer: object) =>
      canvas.dispatchEvent(
        Object.assign(new Event('drop', { cancelable: true }), { clientX, clientY, dataTransfer })
      )
    return { editor, column, first, second, drop, stop: () => scope.stop() }
  }

  test('a component goes into the flow between the layers it is dropped between', () => {
    const { editor, column, first, second, drop, stop } = setup()
    const component = editor.graph.createNode('COMPONENT', editor.state.currentPageId, {
      x: 600,
      width: 80,
      height: 30
    })
    const types = ['application/x-openpencil-component']
    drop(150, 135, { types, files: [], getData: () => component.id })
    const [instanceId] = editor.state.selectedIds
    expect(column.childIds).toEqual([first.id, instanceId, second.id])
    expect(editor.graph.getNode(instanceId)).toMatchObject({ type: 'INSTANCE', x: 0, y: 40 })
    expect([second.y, column.height]).toEqual([70, 110])
    stop()
    editor.dispose()
  })

  test('a file goes into the frame under the cursor, in its flow', async () => {
    const { editor, column, first, second, drop, stop } = setup()
    const markup = '<svg width="20" height="10"><rect width="20" height="10"/></svg>'
    const files = [new File([markup], 'mark.svg', { type: 'image/svg+xml' })]
    const placed = new Promise<void>((resolve) => {
      const off = editor.onEditorEvent('selection:changed', () => {
        off()
        resolve()
      })
    })
    drop(150, 105, { types: ['Files'], files, getData: () => '' })
    await placed
    const [id] = editor.state.selectedIds
    expect(column.childIds).toEqual([id, first.id, second.id])
    expect([first.y, column.height]).toEqual([10, 90])
    stop()
    editor.dispose()
  })
})
