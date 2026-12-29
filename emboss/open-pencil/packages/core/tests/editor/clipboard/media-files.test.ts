import { afterEach, beforeAll, describe, expect, test } from 'bun:test'

import {
  createEditor,
  type Editor,
  type MediaFileError,
  type VideoPosterReader
} from '@open-pencil/core'
import { SkiaRenderer } from '@open-pencil/core/canvas'
import { getCanvasKit } from '@open-pencil/core/canvaskit'
import { initCodec } from '@open-pencil/kiwi/fig/codec'
import {
  MAX_ANIMATION_BYTES,
  MAX_VIDEO_BYTES,
  mediaSourceOf,
  videoPlaybackOf
} from '@open-pencil/scene-graph/media'
import { expectDefined } from '@open-pencil/test-support/assert'
import { ANIMATED_GIF, videoClip } from '@open-pencil/test-support/media'

import { canPlay } from '#core/editor/views/preview'

let ck: Awaited<ReturnType<typeof getCanvasKit>>
beforeAll(async () => {
  ck = await getCanvasKit()
})

const POSTER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])
const readVideoPoster: VideoPosterReader = async () => ({ width: 320, height: 180, image: POSTER })

const editors: Editor[] = []
afterEach(() => {
  for (const editor of editors.splice(0)) editor.dispose()
})

function mediaEditor(reader: VideoPosterReader = readVideoPoster) {
  const editor = createEditor({ readVideoPoster: reader })
  editors.push(editor)
  const problems: MediaFileError[] = []
  editor.onEditorEvent('files:rejected', (rejected) => {
    for (const problem of rejected) problems.push(problem)
  })
  const layers = () => editor.graph.getChildren(editor.state.currentPageId)
  return { editor, problems, layers }
}

const videoFile = (name = 'clip.mp4', content = 'one', type = 'video/mp4') =>
  new File([videoClip(content).slice()], name, { type })

/** A file of `size` bytes that must not be read. */
function unreadFile(name: string, type: string, size: number): File {
  const file = new File([], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  file.arrayBuffer = () => Promise.reject(new Error('read'))
  return file
}

describe('placing videos', () => {
  test('a video becomes a layer of its size that shows its first frame, as one undo step', async () => {
    const { editor, problems, layers } = mediaEditor()
    expect(await editor.placeFiles([videoFile()], 200, 100)).toBe(true)

    const [layer] = layers()
    expect(layer).toMatchObject({ type: 'RECTANGLE', name: 'clip', width: 320, height: 180 })
    const [fill] = layer.fills
    expect(fill).toMatchObject({ type: 'VIDEO', imageScaleMode: 'FILL' })
    expect(editor.graph.images.get(expectDefined(fill.videoHash))).toEqual(videoClip('one'))
    expect(editor.graph.images.get(expectDefined(fill.imageHash))).toEqual(POSTER)
    expect(videoPlaybackOf(fill)).toMatchObject({ autoplay: true, loop: true, muted: true })
    expect(canPlay(editor.graph, layer)).toBe(true)
    expect(problems).toEqual([])

    editor.undoAction()
    expect(layers()).toHaveLength(0)
    expect(editor.undo.canUndo).toBe(false)
    editor.redoAction()
    expect(layers()[0].fills[0].videoHash).toBe(fill.videoHash)
  })

  test('a video over the limit is told by name and never read; the others still land', async () => {
    const { editor, problems, layers } = mediaEditor()
    const large = unreadFile('long.mp4', 'video/mp4', MAX_VIDEO_BYTES + 1)
    const gif = unreadFile('long.gif', 'image/gif', MAX_ANIMATION_BYTES + 1)
    await editor.placeFiles([large, videoFile(), gif], 0, 0)

    expect(layers().map((layer) => layer.name)).toEqual(['clip'])
    expect(
      problems.map(({ fileName, problem, maxBytes }) => [fileName, problem, maxBytes])
    ).toEqual([
      ['long.mp4', 'too-large', MAX_VIDEO_BYTES],
      ['long.gif', 'too-large', MAX_ANIMATION_BYTES]
    ])
  })

  test('a video that cannot be decoded is told, and leaves nothing behind', async () => {
    const { editor, problems, layers } = mediaEditor(() => Promise.reject(new Error('codec')))
    const notVideo = new File(['text'], 'fake.webm', { type: 'video/webm' })
    expect(await editor.placeFiles([videoFile(), notVideo], 0, 0)).toBe(false)

    expect(problems.map((error) => [error.fileName, error.problem]).sort()).toEqual([
      ['clip.mp4', 'unreadable'],
      ['fake.webm', 'unreadable']
    ])
    expect(layers()).toHaveLength(0)
    expect(editor.graph.images.size).toBe(0)
    expect(editor.undo.canUndo).toBe(false)
  })

  test('storeVideo names the clip and its still frame for a paint', async () => {
    const { editor } = mediaEditor()
    const { video, poster } = await editor.storeVideo(videoFile())
    expect(editor.graph.images.get(video)).toEqual(videoClip('one'))
    expect(editor.graph.images.get(poster)).toEqual(POSTER)
    await expect(
      editor.storeVideo(unreadFile('long.mp4', 'video/mp4', MAX_VIDEO_BYTES + 1))
    ).rejects.toThrow('long.mp4 is over 100 MB')
  })
})

describe('placing GIFs', () => {
  test('an animated GIF keeps its bytes and can play', async () => {
    const { editor, layers } = mediaEditor()
    editor.setCanvasKit(ck, new SkiaRenderer(ck, expectDefined(ck.MakeSurface(8, 8))))
    const gif = new File([ANIMATED_GIF.slice()], 'spin.gif', { type: 'image/gif' })
    await editor.placeFiles([gif], 0, 0)
    const [layer] = layers()
    expect(mediaSourceOf(layer.fills[0], editor.graph.images)).toMatchObject({ kind: 'gif' })
    expect(editor.graph.images.get(expectDefined(layer.fills[0].imageHash))).toEqual(ANIMATED_GIF)
    expect(canPlay(editor.graph, layer)).toBe(true)
    editor.updateNode(layer.id, { fills: [{ ...layer.fills[0], visible: false }] })
    expect(canPlay(editor.graph, expectDefined(editor.graph.getNode(layer.id)))).toBe(false)
  })
})

describe('copying a video', () => {
  test('a paste into another document brings the clip and how it plays', async () => {
    await initCodec()
    const from = mediaEditor()
    await from.editor.placeFiles([videoFile('clip.mp4', 'travels')], 0, 0)
    const [layer] = from.layers()
    const fill = { ...layer.fills[0], videoPlayback: { loop: false, muted: false } }
    from.editor.updateNode(layer.id, { fills: [fill] })
    from.editor.select([layer.id])
    const { html } = expectDefined(await from.editor.prepareCopy())

    const to = mediaEditor()
    await to.editor.pasteFromHTML(html)
    const [pasted] = to.layers()
    expect(pasted.fills[0].type).toBe('VIDEO')
    expect(videoPlaybackOf(pasted.fills[0])).toMatchObject({ loop: false, muted: false })
    const hash = expectDefined(pasted.fills[0].videoHash)
    expect(to.editor.graph.images.get(hash)).toEqual(videoClip('travels'))
  })
})
