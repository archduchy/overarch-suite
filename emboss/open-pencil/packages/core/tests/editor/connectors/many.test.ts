import { expect, test } from 'bun:test'

import { boundEndpoint, buildConnectorSublayers } from '@open-pencil/scene-graph/connectors'

import { createEditor } from '#core/editor'

const ELBOWS = 24
const LAYERS = 120

/** A crowded page with elbows to a layer that is walled in, so each looks for long for a way. */
function crowdedBoard() {
  const editor = createEditor()
  const { graph } = editor
  const page = editor.state.currentPageId
  const box = (x: number, y: number, width: number, height: number) =>
    graph.createNode('RECTANGLE', page, { x, y, width, height })
  const far = 60 * LAYERS + 400
  const from = box(0, 0, 50, 50)
  const to = box(far, far, 50, 50)
  box(far - 100, far - 100, 250, 20)
  box(far - 100, far + 130, 250, 20)
  box(far - 100, far - 100, 20, 250)
  box(far + 130, far - 100, 20, 250)
  for (let i = 0; i < LAYERS; i++) box(200 + i * 60, 200 + i * 60, 20, 20)
  const elbows = Array.from({ length: ELBOWS }, () => {
    const connector = graph.createNode('CONNECTOR', page, {
      connectorLineType: 'ELBOWED',
      connectorStart: boundEndpoint(from.id),
      connectorEnd: boundEndpoint(to.id)
    })
    buildConnectorSublayers(graph, connector)
    return connector.id
  })
  return { graph, to, elbows }
}

test('many elbows that take long to route are routed bit by bit', async () => {
  const { graph, to, elbows } = crowdedBoard()
  /** How many of the elbows come down on the middle of the layer they go to. */
  const arrived = () =>
    elbows.filter((id) => {
      const node = graph.getNode(id)
      return node && Math.abs(node.x + node.width - (to.x + to.width / 2)) < 15
    }).length
  const allArrive = async () => {
    for (let tries = 0; tries < 800 && arrived() < ELBOWS; tries++) await Bun.sleep(25)
  }
  await allArrive()
  expect(arrived()).toBe(ELBOWS)

  let longest = 0
  let last = performance.now()
  const watch = setInterval(() => {
    longest = Math.max(longest, performance.now() - last)
    last = performance.now()
  }, 5)
  const from = performance.now()
  graph.updateNode(to.id, { x: to.x + 40, y: to.y + 40 })
  await Bun.sleep(0)
  await allArrive()
  await Bun.sleep(20)
  clearInterval(watch)

  expect(arrived()).toBe(ELBOWS)
  // It takes several turns, of which none lasts for all of them.
  expect(longest).toBeLessThan((performance.now() - from) * 0.75)
}, 60_000)
