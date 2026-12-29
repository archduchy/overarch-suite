import {
  LINK_DRAINED_BYTES,
  type OfferedLink,
  type PeerLink,
  type PeerLinks,
  type PendingLink
} from '@open-pencil/collab/hosting'
import { createDeferred } from '@open-pencil/std/async'
import { SECOND_MS } from '@open-pencil/std/timing'

import { attachLinkAudio } from './audio'

/** Addresses found later than this are left out; those on this network are there at once. */
const GATHERING_MS = 3 * SECOND_MS
/** How long what was sent last gets to leave before the connection goes. */
const CLOSING_MS = 2 * SECOND_MS
/** Far more than arrives between a link opening and hosting taking it. */
const MAX_EARLY_MESSAGES = 256

/** Both sides make both channels themselves, under these IDs, so nobody can open another. */
const BOARD_CHANNEL = { label: 'board', id: 0 }
const AUDIO_CHANNEL = { label: 'audio', id: 1 }

type Channels = { board: RTCDataChannel; audio: RTCDataChannel; inbox: Inbox }

/** Keeps what arrives on the board's channel until hosting takes it. */
interface Inbox {
  take(handler: (chunk: Uint8Array) => void): void
  /** Lets go of everything, now and later. */
  shut(): void
}

function createInbox(board: RTCDataChannel): Inbox {
  const early: Uint8Array[] = []
  const shut = new AbortController()
  let handle = (chunk: Uint8Array) => {
    if (early.length < MAX_EARLY_MESSAGES) early.push(chunk)
    else board.close()
  }
  board.addEventListener(
    'message',
    ({ data }: MessageEvent<unknown>) => {
      if (data instanceof ArrayBuffer) handle(new Uint8Array(data))
    },
    { signal: shut.signal }
  )
  return {
    take(handler) {
      handle = handler
      for (const chunk of early.splice(0)) handler(chunk)
    },
    shut() {
      shut.abort()
      early.length = 0
    }
  }
}

function openChannels(connection: RTCPeerConnection): Channels {
  const open = ({ label, id }: typeof BOARD_CHANNEL) =>
    connection.createDataChannel(label, { ordered: true, negotiated: true, id })
  const board = open(BOARD_CHANNEL)
  board.binaryType = 'arraybuffer'
  board.bufferedAmountLowThreshold = LINK_DRAINED_BYTES
  return { board, audio: open(AUDIO_CHANNEL), inbox: createInbox(board) }
}

/** Settles once every address of this device is in the description, or time is up. */
async function gathered(connection: RTCPeerConnection): Promise<string> {
  if (connection.iceGatheringState !== 'complete') {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, GATHERING_MS)
      connection.addEventListener('icegatheringstatechange', () => {
        if (connection.iceGatheringState !== 'complete') return
        clearTimeout(timer)
        resolve()
      })
    })
  }
  const description = connection.localDescription
  if (!description) throw new Error('The connection was closed')
  return description.sdp
}

function openLink(
  connection: RTCPeerConnection,
  { board, audio, inbox }: Channels,
  offered: boolean
): PeerLink {
  const closeHandlers = new Set<() => void>()
  let ended = false

  function end() {
    if (ended) return
    ended = true
    media.stopAll()
    inbox.shut()
    // Closing a channel sends what is waiting in it first; closing the connection drops it.
    const release = () => {
      clearTimeout(timer)
      connection.close()
    }
    const timer = setTimeout(release, CLOSING_MS)
    if (board.readyState === 'closed' || connection.connectionState === 'failed') release()
    else {
      board.addEventListener('close', release, { once: true })
      board.close()
    }
    for (const handler of closeHandlers) handler()
    closeHandlers.clear()
  }

  const media = attachLinkAudio({
    connection,
    channel: audio,
    polite: offered,
    onFailure: end
  })

  board.addEventListener('close', end)
  audio.addEventListener('close', end)
  connection.addEventListener('connectionstatechange', () => {
    // `disconnected` often passes; hosting asks for signs of life and gives up by itself.
    if (['failed', 'closed'].includes(connection.connectionState)) end()
  })

  return {
    send(chunk) {
      if (ended || board.readyState !== 'open') return
      try {
        board.send(new Uint8Array(chunk))
      } catch {
        // More is waiting than the browser holds, so the stream would have a hole in it.
        end()
      }
    },
    waiting: () => (ended ? 0 : board.bufferedAmount),
    onDrain(handler) {
      board.addEventListener('bufferedamountlow', () => {
        if (!ended) handler()
      })
    },
    onMessage: (handler) => inbox.take(handler),
    onClose(handler) {
      if (ended) handler()
      else closeHandlers.add(handler)
    },
    media,
    close: end
  }
}

/** Settles with the link once both channels are open; rejects when they cannot open. */
function whenOpen(connection: RTCPeerConnection, channels: Channels, offered: boolean) {
  const opened = createDeferred<PeerLink>()
  const settled = new AbortController()
  const { signal } = settled
  const both = [channels.board, channels.audio]

  function giveUp() {
    if (signal.aborted) return
    settled.abort()
    connection.close()
    opened.reject(new Error('No direct connection could be made'))
  }
  for (const channel of both) {
    channel.addEventListener(
      'open',
      () => {
        if (both.some(({ readyState }) => readyState !== 'open')) return
        settled.abort()
        opened.resolve(openLink(connection, channels, offered))
      },
      { signal }
    )
    channel.addEventListener('close', giveUp, { signal })
  }
  connection.addEventListener(
    'connectionstatechange',
    () => {
      if (['failed', 'closed'].includes(connection.connectionState)) giveUp()
    },
    { signal }
  )
  // Whoever gives up on a link need not be waiting for it.
  void opened.promise.catch(() => undefined)
  return { opened: opened.promise, close: giveUp }
}

/**
 * Direct connections between two copies of the app over WebRTC, encrypted between the two. Only
 * `iceServers` are asked how this device is reached from outside; no server passes anything on.
 */
export function createPeerLinks(iceServers: readonly RTCIceServer[]): PeerLinks {
  const connect = () =>
    new RTCPeerConnection({ iceServers: [...iceServers], bundlePolicy: 'max-bundle' })

  async function describe(
    connection: RTCPeerConnection,
    offered: boolean,
    channels: Channels
  ): Promise<PendingLink> {
    const { opened, close } = whenOpen(connection, channels, offered)
    try {
      await connection.setLocalDescription()
      return { description: await gathered(connection), opened, close }
    } catch (error) {
      close()
      throw error
    }
  }

  return {
    carriesAudio: true,
    async offer(): Promise<OfferedLink> {
      const connection = connect()
      const pending = await describe(connection, true, openChannels(connection))
      return {
        ...pending,
        accept: (answer) => connection.setRemoteDescription({ type: 'answer', sdp: answer })
      }
    },
    async answer(offer) {
      const connection = connect()
      try {
        await connection.setRemoteDescription({ type: 'offer', sdp: offer })
        return await describe(connection, false, openChannels(connection))
      } catch (error) {
        connection.close()
        throw error
      }
    }
  }
}
