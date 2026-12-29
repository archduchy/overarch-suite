import { shallowRef, type ShallowRef } from 'vue'

import { AI_ACTIVE_COLOR } from '@open-pencil/core/constants'
import { screenToWorld } from '@open-pencil/core/geometry'
import { computeContentBounds } from '@open-pencil/core/io/formats/raster'
import type { Color } from '@open-pencil/scene-graph/primitives'
import { randomHex } from '@open-pencil/std/random'

import type { RemotePeer } from '@/app/collab/types'
import type { EditorStore } from '@/app/editor/active-store'
import { isOpeningDocument } from '@/app/editor/preparation/opened'
import { appPreferences } from '@/app/settings/preferences/store'
import { PEER_COLORS } from '@/constants'

import { numberedName, pickCallsign } from './callsigns'
import { frameWork, type FramedWork } from './framing'
import { glideViewTo, showCursors, stopViewGlide, type TrackedCursor } from './motion/cursor'
import { switchPageUndrawn } from './pages'
import { MAX_NAME_LENGTH } from './schema'
import type { AgentKind, AgentPresence, FollowTarget, PersonPoint } from './types'

/** Agents' color outside a room, where there is no collaborator color to inherit. */
const SOLO_AGENT_COLOR: Color = { ...AI_ACTIVE_COLOR, a: 1 }

/** Peer colors this close to the AI blue (as a distance in RGB) cannot be told apart from it. */
const AI_BLUE_CLEARANCE = 0.2

/**
 * Outside a room each of our agents wears a color of its own, so a coding agent's subagents are
 * told apart: the AI blue first, then the peer colors that stay clear of it. In a room, peers draw
 * every agent of ours in our collaborator color, so ours do too, and callsigns tell them apart.
 */
const SOLO_AGENT_COLORS: readonly Color[] = [
  SOLO_AGENT_COLOR,
  ...PEER_COLORS.filter(
    ({ r, g, b }) =>
      Math.hypot(r - SOLO_AGENT_COLOR.r, g - SOLO_AGENT_COLOR.g, b - SOLO_AGENT_COLOR.b) >
      AI_BLUE_CLEARANCE
  )
]

interface Presence {
  /** Agents running in this app for the document. */
  agents: ShallowRef<readonly AgentPresence[]>
  /** People in the room, with their agents. */
  peers: ShallowRef<readonly RemotePeer[]>
  /** The local collaborator's color while in a room. */
  ownerColor: ShallowRef<Color | null>
  /** Who the viewport follows, if anyone. */
  following: ShallowRef<FollowTarget | null>
  /** The page following put the view on; landing anywhere else means you left. */
  followPage: string | null
  /** The page a follow switch is on its way to, so cursor updates do not restart it. */
  switching: string | null
  /** The view following last put on an agent's work, kept while that shows what it touches. */
  framed: FramedWork | null
  /** True while following centers the view; any other viewport change is yours. */
  moving: boolean
  /** Our agents the person stopped following mid-work; following them again waits until they rest. */
  declined: Set<string>
  /** The person moved the view while an agent worked: it stays theirs until they follow again. */
  viewTaken: boolean
  /** True while an agent places the view itself, which is not the person's doing. */
  placedByAgent: boolean
  /** The page an agent is showing, for the same reason. */
  pageByAgent: string | null
  /** The agent Follow agents started following, which ends when it rests; null for one picked. */
  autoFollowed: string | null
  /** The color each of our agents wears outside a room, which it keeps while others come and go. */
  colors: Map<string, Color>
}

const presences = new WeakMap<EditorStore, Presence>()

export function presenceOf(store: EditorStore): Presence {
  const existing = presences.get(store)
  if (existing) return existing
  const presence: Presence = {
    agents: shallowRef([]),
    peers: shallowRef([]),
    ownerColor: shallowRef(null),
    following: shallowRef(null),
    followPage: null,
    switching: null,
    framed: null,
    moving: false,
    declined: new Set(),
    viewTaken: false,
    placedByAgent: false,
    pageByAgent: null,
    autoFollowed: null,
    colors: new Map()
  }
  presences.set(store, presence)
  store.onEditorEvent('page:changed', (pageId) => {
    stopIfLeftFollowedPage(store)
    // Still following after a page change means following made it.
    if (!presence.following.value && pageId !== presence.pageByAgent) personMovedView(store)
    refreshCursors(store)
  })
  // Zooming or fitting the view yourself, by any shortcut or menu, ends following. A page
  // switch restores that page's viewport without this event, so only centering is ours.
  store.onEditorEvent('viewport:changed', () => {
    if (presence.moving) return
    if (presence.following.value) stopFollowing(store, true)
    if (!presence.placedByAgent) personMovedView(store)
  })
  return presence
}

/** Our agent's color: the owner's in a room, as peers see it, else the one it was given. */
export function localAgentColor(store: EditorStore, agentId: string): Color {
  const { ownerColor, colors } = presenceOf(store)
  return ownerColor.value ?? colors.get(agentId) ?? SOLO_AGENT_COLOR
}

/** The first color none of our agents wears, or the next in turn once every one is taken. */
function freeColor({ colors }: Presence): Color {
  const taken = new Set(colors.values())
  return (
    SOLO_AGENT_COLORS.find((color) => !taken.has(color)) ??
    SOLO_AGENT_COLORS[colors.size % SOLO_AGENT_COLORS.length]
  )
}

/** Someone working on a page, as page lists show them. */
export interface PagePresenceEntry {
  /** Stable per person or agent; names can repeat, such as two people named Anonymous. */
  id: string
  kind: 'person' | 'agent'
  name: string
  color: Color
}

/** The page an agent is working on, or undefined while it is idle. */
export function agentPage(agent: AgentPresence): string | undefined {
  return agent.status === 'idle' ? undefined : (agent.pageId ?? agent.cursor?.pageId)
}

/**
 * People and working agents by page. Reads reactive state, so computed values that call it
 * update as people move and agents start and stop.
 */
export function presenceByPage(store: EditorStore): Map<string, PagePresenceEntry[]> {
  const { agents, peers } = presenceOf(store)
  const byPage = new Map<string, PagePresenceEntry[]>()
  const add = (pageId: string | undefined, entry: PagePresenceEntry) => {
    if (pageId) byPage.set(pageId, [...(byPage.get(pageId) ?? []), entry])
  }
  for (const peer of peers.value) {
    add(peer.cursor?.pageId, {
      id: `person:${peer.clientId}`,
      kind: 'person',
      name: peer.name,
      color: peer.color
    })
    for (const agent of peer.agents)
      add(agentPage(agent), {
        id: `agent:${agent.id}`,
        kind: 'agent',
        name: agent.name,
        color: peer.color
      })
  }
  for (const agent of agents.value) {
    add(agentPage(agent), {
      id: `agent:${agent.id}`,
      kind: 'agent',
      name: agent.name,
      color: localAgentColor(store, agent.id)
    })
  }
  return byPage
}

function agentCursor(agent: AgentPresence, color: Color, pageId: string): TrackedCursor[] {
  if (agent.status === 'idle' || agent.cursor?.pageId !== pageId) return []
  const { x, y } = agent.cursor
  return [
    {
      id: `agent:${agent.id}`,
      kind: 'agent',
      name: agent.name,
      color,
      x,
      y,
      selection: agent.selection,
      outline: agent.outline
    }
  ]
}

/** Draw everyone working on the page on screen: people, their agents, and ours. */
export function refreshCursors(store: EditorStore): void {
  const { agents, peers } = presenceOf(store)
  const pageId = store.state.currentPageId
  showCursors(store, [
    ...peers.value.flatMap((peer): TrackedCursor[] => [
      ...(peer.cursor?.pageId === pageId
        ? [
            {
              id: `person:${peer.clientId}`,
              kind: 'person' as const,
              name: peer.name,
              color: peer.color,
              ...peer.cursor,
              selection: peer.selection
            }
          ]
        : []),
      ...peer.agents.flatMap((agent) => agentCursor(agent, peer.color, pageId))
    ]),
    ...agents.value.flatMap((agent) => agentCursor(agent, localAgentColor(store, agent.id), pageId))
  ])
  autoFollow(store)
  keepFollowing(store)
}

/** An agent in a run: following it starts here and waits for its first cursor. */
function isWorking(agent: AgentPresence): boolean {
  return agent.status !== 'idle'
}

/**
 * With Follow agents on, the view follows our agents while they work: whichever starts first
 * when nobody is followed, and the next one at work once the followed agent rests. Following
 * starts with the run, so leaving the page or moving the view while the agent thinks counts as
 * stopping, and an agent the person stopped following is left alone until it rests. Once they
 * moved the view themselves meanwhile, later runs leave it with them too. When the last one rests, as its reply finishes, stops, or fails, following ends; an agent the person
 * picked to follow keeps its followers while it rests.
 */
function autoFollow(store: EditorStore): void {
  const presence = presenceOf(store)
  const working = presence.agents.value.filter(isWorking)
  for (const id of presence.declined) {
    if (!working.some((agent) => agent.id === id)) presence.declined.delete(id)
  }
  const target = presence.following.value
  if (target?.kind !== 'agent' || target.agentId !== presence.autoFollowed) {
    presence.autoFollowed = null
  }
  if (!appPreferences.value.chat.followAgents) return
  if (target?.kind === 'person') return
  if (target && working.some((agent) => agent.id === target.agentId)) return
  // A followed agent of someone else's is theirs to stop; only a resting one of ours hands over.
  if (target && !presence.agents.value.some((agent) => agent.id === target.agentId)) return
  const next = presence.viewTaken
    ? undefined
    : working.find((agent) => !presence.declined.has(agent.id))
  if (next) {
    presence.following.value = { kind: 'agent', agentId: next.id }
    presence.framed = null
    presence.autoFollowed = next.id
    presence.followPage = store.state.currentPageId
  } else if (presence.autoFollowed !== null && target?.agentId === presence.autoFollowed) {
    presence.autoFollowed = null
    stopFollowing(store, false)
  }
}

/**
 * Moves the view on to `agentId`, one of our agents that just edited, when Follow agents follows
 * another that `isQuiet`: an edit is seen as it lands, not once the quiet one is taken to rest.
 */
export function followEditingAgent(
  store: EditorStore,
  agentId: string,
  isQuiet: (followedId: string) => boolean
): void {
  const presence = presenceOf(store)
  const followed = presence.autoFollowed
  if (followed === null || followed === agentId || presence.declined.has(agentId)) return
  if (!isQuiet(followed)) return
  presence.following.value = { kind: 'agent', agentId }
  presence.autoFollowed = agentId
  presence.framed = null
  keepFollowing(store)
}

/**
 * Follow agents was turned on or off in the app. On, the view follows our agents at work right
 * away, also where the person had taken it over; off, it lets go of the one it followed by itself.
 */
export function followAgentsChanged(store: EditorStore, on: boolean): void {
  const presence = presenceOf(store)
  if (on) {
    presence.viewTaken = false
    presence.declined.clear()
    autoFollow(store)
    keepFollowing(store)
    return
  }
  const target = presence.following.value
  if (target?.kind === 'agent' && target.agentId === presence.autoFollowed) {
    stopFollowing(store, false)
  }
}

/** Whether Follow agents may take this document's view: it is on, and the view is not taken. */
export function followsAgents(store: EditorStore): boolean {
  return appPreferences.value.chat.followAgents && !presenceOf(store).viewTaken
}

/**
 * The person moved the view. While an agent they left is at work, that takes the view over from
 * Follow agents; a click or Escape alone only stops following for that run. A document being
 * opened or reloaded places its own view.
 */
export function personMovedView(store: EditorStore): void {
  const presence = presenceOf(store)
  if (presence.declined.size > 0 && !isOpeningDocument(store)) presence.viewTaken = true
}

/** Runs `place`, which moves the view for an agent's own call, such as `set_viewport`. */
export function placeViewForAgent(store: EditorStore, place: () => void): void {
  const presence = presenceOf(store)
  presence.placedByAgent = true
  try {
    place()
  } finally {
    presence.placedByAgent = false
  }
}

/** Shows `pageId` for an agent's own call, such as `switch_page`. */
export async function showPageForAgent(store: EditorStore, pageId: string): Promise<void> {
  const presence = presenceOf(store)
  presence.pageByAgent = pageId
  try {
    await switchPageUndrawn(store, pageId)
  } finally {
    if (presence.pageByAgent === pageId) presence.pageByAgent = null
  }
}

/**
 * Where the followed person or agent is: null when they left, idle while an agent rests or a
 * person has not pointed anywhere yet.
 */
function followedPoint(store: EditorStore, target: FollowTarget): FollowedPoint | 'idle' | null {
  const { agents, peers } = presenceOf(store)
  if (target.kind === 'person') {
    const peer = peers.value.find((entry) => entry.clientId === target.clientId)
    return peer ? (peer.cursor ?? 'idle') : null
  }
  const agent = [...agents.value, ...peers.value.flatMap((peer) => peer.agents)].find(
    (entry) => entry.id === target.agentId
  )
  if (!agent) return null
  if (agent.status === 'idle' || !agent.cursor) return 'idle'
  return { ...agent.cursor, work: agent.selection, reads: agent.status !== 'editing' }
}

/** Whether the view follows an agent by itself, rather than because the person picked it. */
function isAutoFollowed({ autoFollowed, following }: Presence): boolean {
  return following.value?.kind === 'agent' && following.value.agentId === autoFollowed
}

/** Where the view follows someone to, with the layers an agent works on. */
interface FollowedPoint extends PersonPoint {
  work?: readonly string[]
  /** An agent that changed nothing there. */
  reads?: boolean
}

/** Move the view to the followed person or agent; stop when they are gone. */
function keepFollowing(store: EditorStore): void {
  const presence = presenceOf(store)
  const target = presence.following.value
  if (!target) return
  const point = followedPoint(store, target)
  if (point === 'idle') return
  if (!point) {
    presence.following.value = null
    return
  }
  // A peer's cursor can name a page this document does not have; wait as for a resting agent.
  if (store.graph.getNode(point.pageId)?.type !== 'CANVAS') return
  // What an agent only reads on another page is no reason to take the person there.
  if (point.pageId !== store.state.currentPageId && point.reads && isAutoFollowed(presence)) return
  presence.followPage = point.pageId
  if (point.pageId !== store.state.currentPageId) {
    // Each switch cancels the one before it, so frequent cursor updates must not restart one
    // already heading to this page; when it lands, follow wherever they went meanwhile.
    if (presence.switching === point.pageId) return
    const pageId = point.pageId
    presence.switching = pageId
    presence.framed = null
    void switchPageUndrawn(store, pageId).finally(() => {
      if (presence.switching === pageId) presence.switching = null
      if (store.state.currentPageId === pageId) keepFollowing(store)
    })
    return
  }
  const framed = point.work ? frameWork(store, point.work, point.pageId, presence.framed) : null
  if (framed && framed === presence.framed) return
  // Null while following the cursor, which leaves the frames, so coming back frames them again.
  presence.framed = framed
  const { width, height } = store.getViewportSize()
  const middle = { x: width / 2, y: height / 2 }
  const center = framed ? screenToWorld(framed.view, middle) : point
  const zoom = framed?.view.zoom ?? point.zoom ?? store.state.zoom
  glideViewTo(store, center, zoom, (x, y, zoom) => {
    // Following ended while the view was on its way: leave it where the person left it.
    if (!presence.following.value) return
    presence.moving = true
    try {
      store.centerOn(x, y, zoom)
    } finally {
      presence.moving = false
    }
  })
}

/** A page change following did not make is yours, so it ends following, even of a resting agent. */
function stopIfLeftFollowedPage(store: EditorStore): void {
  const presence = presenceOf(store)
  if (presence.following.value && store.state.currentPageId !== presence.followPage) {
    declineFollowed(presence)
    presence.following.value = null
  }
}

/** The person stopped following an agent of ours at work: auto-follow leaves it until it rests. */
function declineFollowed(presence: Presence): void {
  const target = presence.following.value
  if (target?.kind !== 'agent') return
  const agent = presence.agents.value.find((entry) => entry.id === target.agentId)
  if (agent && isWorking(agent)) presence.declined.add(agent.id)
}

/** Who the view follows, for showing it: their name, an agent's owner, and the color. */
export interface FollowedLabel {
  kind: FollowTarget['kind']
  name: string
  /** For an agent, the person who runs it; undefined for our own agents. */
  owner?: string
  color: Color
}

export function followedLabel(store: EditorStore): FollowedLabel | null {
  const { agents, peers, following } = presenceOf(store)
  const target = following.value
  if (!target) return null
  if (target.kind === 'person') {
    const peer = peers.value.find((entry) => entry.clientId === target.clientId)
    return peer ? { kind: 'person', name: peer.name, color: peer.color } : null
  }
  const own = agents.value.find((agent) => agent.id === target.agentId)
  if (own) return { kind: 'agent', name: own.name, color: localAgentColor(store, own.id) }
  for (const peer of peers.value) {
    const agent = peer.agents.find((entry) => entry.id === target.agentId)
    if (agent) return { kind: 'agent', name: agent.name, owner: peer.name, color: peer.color }
  }
  return null
}

/** Stop following; a follow switch still loading is overtaken, so it does not land later. */
function stopFollowing(store: EditorStore, byPerson: boolean): void {
  const presence = presenceOf(store)
  if (byPerson) declineFollowed(presence)
  presence.following.value = null
  presence.framed = null
  stopViewGlide(store)
  if (presence.switching) {
    presence.switching = null
    void store.switchPage(store.state.currentPageId)
  }
}

/**
 * Stops following in `store` for Escape, which takes it before the editor's own Escape; false when
 * nothing is followed, so the editor's runs.
 */
export function stopFollowingOnEscape(store: EditorStore): boolean {
  if (!presenceOf(store).following.value) return false
  stopFollowing(store, true)
  return true
}

/** Follow a person or an agent, or stop following with null. */
export function follow(store: EditorStore, target: FollowTarget | null): void {
  if (!target) {
    stopFollowing(store, true)
    return
  }
  const presence = presenceOf(store)
  presence.viewTaken = false
  presence.following.value = target
  presence.framed = null
  // Picked by the person, so it keeps following an agent that rests.
  presence.autoFollowed = null
  presence.followPage = store.state.currentPageId
  keepFollowing(store)
}

/** Rename one of our agents; the new name reaches the room with our next awareness update. */
export function renameAgent(store: EditorStore, agentId: string, name: string): void {
  const trimmed = name.trim().slice(0, MAX_NAME_LENGTH)
  const presence = presenceOf(store)
  if (!trimmed) return
  presence.agents.value = presence.agents.value.map((agent) =>
    agent.id === agentId ? { ...agent, name: trimmed } : agent
  )
  refreshCursors(store)
}

export function setPeers(store: EditorStore, peers: readonly RemotePeer[]): void {
  presenceOf(store).peers.value = peers
  refreshCursors(store)
}

export function setOwnerColor(store: EditorStore, color: Color | null): void {
  presenceOf(store).ownerColor.value = color
  refreshCursors(store)
}

export interface AgentHandle {
  readonly id: string
  readonly name: string
  update: (patch: Partial<Omit<AgentPresence, 'id' | 'name' | 'kind'>>) => void
  remove: () => void
}

/**
 * Announce an agent working in this document under a name unique among visible agents: the one
 * it asked for, numbered if another agent wears it, or else a callsign.
 */
export function addAgent(
  store: EditorStore,
  kind: AgentKind,
  model?: string,
  name?: string
): AgentHandle {
  const presence = presenceOf(store)
  const taken = new Set([
    ...presence.agents.value.map((agent) => agent.name),
    ...presence.peers.value.flatMap((peer) => peer.agents.map((agent) => agent.name))
  ])
  const agent: AgentPresence = {
    id: randomHex(8),
    name: name ? numberedName(name, taken, MAX_NAME_LENGTH) : pickCallsign(taken),
    kind,
    model,
    status: 'idle'
  }
  presence.colors.set(agent.id, freeColor(presence))
  presence.agents.value = [...presence.agents.value, agent]
  const current = () => presence.agents.value.find((entry) => entry.id === agent.id)
  const replace = (next: AgentPresence | null) => {
    const agents = presence.agents.value
    presence.agents.value = next
      ? agents.map((entry) => (entry.id === agent.id ? next : entry))
      : agents.filter((entry) => entry.id !== agent.id)
    if (!next) presence.colors.delete(agent.id)
    refreshCursors(store)
  }
  return {
    id: agent.id,
    // The owner may rename the agent.
    get name() {
      return current()?.name ?? agent.name
    },
    update: (patch) => {
      const entry = current()
      if (entry) replace({ ...entry, ...patch })
    },
    remove: () => replace(null)
  }
}

/**
 * Where an agent shows it is working on `nodeIds`: on the page they are on, whichever page the
 * agent started from, with its cursor at their top-left corner and their outlines. Null when
 * none of them is in the document.
 */
export function agentPlacement(
  store: EditorStore,
  nodeIds: readonly string[],
  fallbackPageId: string
): Pick<AgentPresence, 'pageId' | 'cursor' | 'selection' | 'outline'> | null {
  const present = nodeIds.filter((id) => store.graph.getNode(id))
  const bounds = computeContentBounds(store.graph, present)
  if (!bounds) return null
  const [first] = present
  const pageId = (first && store.graph.pageOf(first)) ?? fallbackPageId
  return {
    pageId,
    cursor: { x: bounds.minX, y: bounds.minY, pageId },
    selection: present,
    outline: undefined
  }
}
