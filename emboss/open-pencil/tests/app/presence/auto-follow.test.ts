import 'fake-indexeddb/auto'
import { afterEach, expect, test } from 'bun:test'

import { sleep } from '@open-pencil/std/timing'

import { handleActivateDocument } from '@/app/automation/bridge/app-handlers'
import { makeFigmaFromStore } from '@/app/automation/bridge/figma-factory'
import { createEditorStore } from '@/app/editor/session/create'
import { useFollowAgents } from '@/app/presence/follow-agents'
import { addAgent, follow, presenceOf, setPeers } from '@/app/presence/registry'
import { appPreferences } from '@/app/settings/preferences/store'

const stores: ReturnType<typeof createEditorStore>[] = []
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose()
  appPreferences.value.chat.followAgents = true
})

function setup() {
  const store = createEditorStore()
  stores.push(store)
  // Nothing draws here, so page switches take their page as drawn.
  store.preparationController.acknowledgePresentation({
    renderVersion: Number.MAX_SAFE_INTEGER,
    sceneVersion: Number.MAX_SAFE_INTEGER
  })
  return { store, pageId: store.state.currentPageId }
}

const following = (store: ReturnType<typeof createEditorStore>) => presenceOf(store).following.value

test('with Follow agents on, the view follows an agent from the start of its run', () => {
  const { store, pageId } = setup()
  const agent = addAgent(store, 'mcp')
  expect(following(store)).toBeNull()
  agent.update({ status: 'thinking', pageId })
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })
})

test('an agent the person stopped following is left alone until it rests', () => {
  const { store, pageId } = setup()
  const agent = addAgent(store, 'chat')
  agent.update({ status: 'editing', cursor: { x: 10, y: 10, pageId } })
  follow(store, null)
  agent.update({ cursor: { x: 40, y: 40, pageId } })
  expect(following(store)).toBeNull()

  agent.update({ status: 'idle', cursor: undefined })
  agent.update({ status: 'thinking' })
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })
})

test('when the followed agent rests, the view moves on to one still at work', () => {
  const { store, pageId } = setup()
  const first = addAgent(store, 'chat')
  const second = addAgent(store, 'mcp')
  first.update({ status: 'editing', cursor: { x: 10, y: 10, pageId } })
  second.update({ status: 'editing', cursor: { x: 90, y: 90, pageId } })
  expect(following(store)).toEqual({ kind: 'agent', agentId: first.id })
  first.update({ status: 'idle', cursor: undefined })
  expect(following(store)).toEqual({ kind: 'agent', agentId: second.id })
})

test('what an agent reads on another page leaves the person on theirs, an edit does not', async () => {
  const { store, pageId } = setup()
  const other = store.addPage('Other')
  await store.switchPage(pageId)
  const agent = addAgent(store, 'mcp')
  agent.update({ status: 'thinking', pageId })
  agent.update({ status: 'thinking', cursor: { x: 5, y: 5, pageId: other } })
  await sleep(5)
  expect(store.state.currentPageId).toBe(pageId)
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })

  agent.update({ status: 'editing', cursor: { x: 5, y: 5, pageId: other } })
  await sleep(5)
  expect(store.state.currentPageId).toBe(other)

  // Somebody who picked the agent wants to see what it looks at.
  follow(store, { kind: 'agent', agentId: agent.id })
  agent.update({ status: 'thinking', cursor: { x: 5, y: 5, pageId } })
  await sleep(5)
  expect(store.state.currentPageId).toBe(pageId)
})

test('following a person is never taken over by an agent', () => {
  const { store, pageId } = setup()
  setPeers(store, [
    {
      clientId: 7,
      name: 'Ana',
      color: { r: 1, g: 0, b: 0, a: 1 },
      agents: [],
      cursor: { x: 0, y: 0, pageId }
    }
  ])
  follow(store, { kind: 'person', clientId: 7 })
  addAgent(store, 'chat').update({ status: 'editing', cursor: { x: 5, y: 5, pageId } })
  expect(following(store)).toEqual({ kind: 'person', clientId: 7 })
})

test('with Follow agents off, agents are followed only by clicking Follow', () => {
  const { store, pageId } = setup()
  appPreferences.value.chat.followAgents = false
  const agent = addAgent(store, 'chat')
  agent.update({ status: 'editing', cursor: { x: 10, y: 10, pageId } })
  expect(following(store)).toBeNull()

  useFollowAgents(store).value = true
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })
})

test('turning Follow agents off lets go of the agent it followed, not of one picked', () => {
  const { store, pageId } = setup()
  const followAgents = useFollowAgents(store)
  const agent = addAgent(store, 'mcp')
  agent.update({ status: 'editing', cursor: { x: 10, y: 10, pageId } })
  followAgents.value = false
  expect(appPreferences.value.chat.followAgents).toBe(false)
  expect(following(store)).toBeNull()

  follow(store, { kind: 'agent', agentId: agent.id })
  followAgents.value = false
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })
})

/** An agent's run, which the person leaves by `leave`, and then the start of its next run. */
async function nextRunAfter(
  store: ReturnType<typeof createEditorStore>,
  leave: () => void | Promise<void>
) {
  const pageId = store.state.currentPageId
  const agent = addAgent(store, 'mcp')
  agent.update({ status: 'editing', cursor: { x: 10, y: 10, pageId } })
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })
  await leave()
  expect(following(store)).toBeNull()
  agent.update({ status: 'idle', cursor: undefined })
  agent.update({ status: 'editing', cursor: { x: 900, y: 900, pageId } })
  return agent
}

test('a view the person moved during a run is left with them in the next runs', async () => {
  const { store, pageId } = setup()
  await nextRunAfter(store, () => store.pan(120, 0))
  expect(following(store)).toBeNull()

  addAgent(store, 'chat').update({ status: 'thinking', pageId })
  expect(following(store)).toBeNull()
})

test('scrolling, which stops following before it moves the view, takes the view over too', async () => {
  const { store } = setup()
  await nextRunAfter(store, () => {
    follow(store, null)
    store.pan(0, 80)
  })
  expect(following(store)).toBeNull()
})

test('opening another page during a run takes the view over', async () => {
  const { store } = setup()
  const other = store.graph.addPage('Other')
  await nextRunAfter(store, () => store.switchPage(other.id))
  expect(following(store)).toBeNull()
})

test('a view taken over in one document is followed in another', async () => {
  const { store } = setup()
  await nextRunAfter(store, () => store.pan(120, 0))
  // Opening the document again gives it a store of its own.
  const { store: reopened, pageId } = setup()
  const agent = addAgent(reopened, 'mcp')
  agent.update({ status: 'thinking', pageId })
  expect(following(reopened)).toEqual({ kind: 'agent', agentId: agent.id })
})

test('pressing follow, or turning Follow agents on again, gives the view back', async () => {
  const { store, pageId } = setup()
  const agent = await nextRunAfter(store, () => store.pan(120, 0))
  const followed = { kind: 'agent', agentId: agent.id } as const

  follow(store, followed)
  // Picked by the person, so it is followed until they stop; let go without moving the view.
  follow(store, null)
  agent.update({ status: 'idle', cursor: undefined })
  agent.update({ status: 'thinking', pageId })
  expect(following(store)).toEqual(followed)

  store.pan(120, 0)
  expect(following(store)).toBeNull()
  const followAgents = useFollowAgents(store)
  followAgents.value = false
  followAgents.value = true
  expect(following(store)).toEqual(followed)
})

test("an agent's own view and page changes do not take the view over", async () => {
  const { store, pageId } = setup()
  const other = store.graph.addPage('Other')
  const view = await nextRunAfter(store, () => {
    makeFigmaFromStore(store).viewport.center = { x: 400, y: 300 }
  })
  expect(following(store)).toEqual({ kind: 'agent', agentId: view.id })
  view.remove()

  const page = await nextRunAfter(store, async () => {
    await handleActivateDocument(
      { store, documentId: 'tab', documentName: 'Doc', pageId: other.id, pageName: 'Other' },
      {}
    )
  })
  expect(store.state.currentPageId).toBe(other.id)
  expect(following(store)).toEqual({ kind: 'agent', agentId: page.id })
  expect(pageId).not.toBe(other.id)
})

test('a document reloading during a run does not take the view over', async () => {
  const { store } = setup()
  const reloaded = createEditorStore()
  stores.push(reloaded)
  // Its first page, which a reload lands on, is not the one on screen.
  reloaded.graph.addPage('Front')
  reloaded.graph.deleteNode(reloaded.state.currentPageId)
  const agent = await nextRunAfter(store, () => {
    store.state.preparation = {
      id: 1,
      kind: 'document-reload',
      phase: 'materializing',
      subject: null,
      detail: null,
      progress: null,
      startedAt: 0
    }
    store.replaceGraph(reloaded.graph)
    store.state.preparation = null
  })
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })
})

test('following that Follow agents started ends when the agent rests', () => {
  const { store, pageId } = setup()
  const agent = addAgent(store, 'chat')
  agent.update({ status: 'editing', cursor: { x: 10, y: 10, pageId } })
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })

  // A reply finishing, stopping, or failing all put the agent to rest.
  agent.update({ status: 'idle', cursor: undefined })
  expect(following(store)).toBeNull()
})

test('an agent the person picked to follow keeps its followers while it rests', () => {
  const { store, pageId } = setup()
  const agent = addAgent(store, 'chat')
  agent.update({ status: 'editing', cursor: { x: 10, y: 10, pageId } })
  follow(store, { kind: 'agent', agentId: agent.id })

  agent.update({ status: 'idle', cursor: undefined })
  expect(following(store)).toEqual({ kind: 'agent', agentId: agent.id })
})
