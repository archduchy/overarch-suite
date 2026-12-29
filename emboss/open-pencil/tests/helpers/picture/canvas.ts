import type { Page } from '@playwright/test'

/** Selects a new layer with a picture of a disc: on one color, or on two, which is worth a look. */
export function selectPicture(page: Page, ground: 'plain' | 'two colors') {
  return page.evaluate(async (kind) => {
    const store = window.openPencil?.getStore?.()
    if (!store) throw new Error('OpenPencil store not initialized')
    const canvas = new OffscreenCanvas(300, 200)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('No canvas')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, 300, 200)
    if (kind === 'two colors') {
      context.fillStyle = '#c9b48f'
      context.fillRect(0, 120, 300, 80)
    }
    context.fillStyle = '#1f5fbf'
    context.arc(150, 100, 60, 0, Math.PI * 2)
    context.fill()
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    const imageHash = store.storeImage(new Uint8Array(await blob.arrayBuffer()))
    const node = store.graph.createNode('RECTANGLE', store.state.currentPageId, {
      x: 100,
      y: 100,
      width: 300,
      height: 200,
      fills: [
        {
          type: 'IMAGE',
          color: { r: 0, g: 0, b: 0, a: 1 },
          opacity: 1,
          visible: true,
          imageHash,
          imageScaleMode: 'FILL'
        }
      ]
    })
    store.select([node.id])
    return node.id
  }, ground)
}
