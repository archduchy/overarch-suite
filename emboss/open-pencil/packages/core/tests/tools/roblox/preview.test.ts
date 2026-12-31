import { describe, expect, test } from 'bun:test'

import { FigmaAPI } from '@open-pencil/core/figma-api'
import { SceneGraph } from '@open-pencil/scene-graph'

import { previewRobloxScreen } from '#core/tools/roblox'

describe('preview_roblox_screen', () => {
  test('gives a picture and what is wrong on each device', async () => {
    const figma = new FigmaAPI(new SceneGraph())
    const screen = figma.createFrame()
    screen.resize(1920, 1080)
    const text = figma.createText()
    text.characters = 'Fine print'
    text.fontSize = 14
    text.x = 1000
    text.y = 500
    screen.appendChild(text)
    const result = await previewRobloxScreen.execute(figma, {
      id: screen.id,
      devices: ['iPhone SE'],
      touch_controls: false
    })
    expect(result).toMatchObject({
      mimeType: 'image/png',
      devices: [
        {
          device: 'iPhone SE',
          width: 568,
          height: 320,
          findings: [{ mark: 1, problem: 'small_text', id: text.id }]
        }
      ]
    })
  })

  test('refuses a layer and a device there is not', async () => {
    const figma = new FigmaAPI(new SceneGraph())
    const { id } = figma.createFrame()
    await expect((async () => previewRobloxScreen.execute(figma, { id: '9:9' }))()).rejects.toThrow(
      '9:9'
    )
    await expect(
      (async () => previewRobloxScreen.execute(figma, { id, devices: ['Nokia'] }))()
    ).rejects.toThrow('Nokia')
  })
})
