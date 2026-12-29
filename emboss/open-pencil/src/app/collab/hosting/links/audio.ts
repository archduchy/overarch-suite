import * as v from 'valibot'

import { screenDescription, type LinkMedia } from '@open-pencil/collab/hosting'
import { SECOND_MS } from '@open-pencil/std/timing'

/** The most audio one side sends at once: a full board in one call, with room to spare. */
const MAX_LABELS = 16
const MAX_LABEL_LENGTH = 64
const MAX_MESSAGE_LENGTH = 64 * 1024
/** How many messages may come at once, and how fast more may follow. */
const MESSAGE_BURST = 60
const MESSAGE_INTERVAL_MS = SECOND_MS / 5

const labelSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_LABEL_LENGTH))
/** A change of what a side sends: its SDP, and whose voice each of its sections carries. */
const audioMessageSchema = v.strictObject({
  type: v.picklist(['offer', 'answer']),
  sdp: v.string(),
  labels: v.pipe(
    v.array(v.strictObject({ mid: labelSchema, label: labelSchema })),
    v.maxLength(MAX_LABELS)
  )
})
type AudioMessage = v.InferOutput<typeof audioMessageSchema>
type AudioLabels = AudioMessage['labels']

function parseMessage(data: unknown): AudioMessage | null {
  if (typeof data !== 'string' || data.length > MAX_MESSAGE_LENGTH) return null
  let value: unknown
  try {
    value = JSON.parse(data)
  } catch {
    return null
  }
  const parsed = v.safeParse(audioMessageSchema, value)
  return parsed.success ? parsed.output : null
}

/** Whether another message may come now, so nobody keeps this side busy with changes. */
function createMessageLimit() {
  let left = MESSAGE_BURST
  let countedAt = Date.now()
  return () => {
    const now = Date.now()
    left = Math.min(MESSAGE_BURST, left + (now - countedAt) / MESSAGE_INTERVAL_MS)
    countedAt = now
    if (left < 1) return false
    left--
    return true
  }
}

function receives(transceiver: RTCRtpTransceiver): boolean {
  return transceiver.currentDirection === 'recvonly' || transceiver.currentDirection === 'sendrecv'
}

export interface LinkAudioOptions {
  connection: RTCPeerConnection
  /** Carries the changes between the two sides. */
  channel: RTCDataChannel
  /** The side that gives way when both change something at once. */
  polite: boolean
  /** The other side sent what no app sends, or a change failed: the link has to end. */
  onFailure: () => void
}

/**
 * Audio on an open connection. Each voice has a section of its own in the connection's SDP, used
 * again for another once it stops; changes are agreed as in WebRTC's "perfect negotiation".
 */
export function attachLinkAudio({
  connection,
  channel,
  polite,
  onFailure
}: LinkAudioOptions): LinkMedia & { stopAll(): void } {
  const mayReceive = createMessageLimit()
  const sending = new Map<string, RTCRtpTransceiver>()
  /** Sections of ours that carry nothing now. */
  const idle: RTCRtpTransceiver[] = []
  const heard = new Map<string, MediaStreamTrack>()
  let theirLabels: AudioLabels = []
  let trackHandler: ((label: string, track: MediaStreamTrack | null) => void) | null = null
  let offering = false
  let acceptingAnswer = false
  let stopped = false

  function fail() {
    if (stopped) return
    stopped = true
    onFailure()
  }

  /**
   * Whether voices no longer go anywhere. A connection can be closed before its link hears of it,
   * and changing what a closed one sends throws.
   */
  const gone = () => stopped || connection.signalingState === 'closed'

  function ourLabels(): AudioLabels {
    return [...sending].flatMap(([label, { mid }]) => (mid ? [{ mid, label }] : []))
  }

  function sendDescription() {
    const description = connection.localDescription
    if (!description || channel.readyState !== 'open') return
    if (description.type !== 'offer' && description.type !== 'answer') return
    const message: AudioMessage = {
      type: description.type,
      sdp: description.sdp,
      labels: ourLabels()
    }
    channel.send(JSON.stringify(message))
  }

  /** Tells the handler which voices began and ended since the last change. */
  function updateHeard() {
    const next = new Map<string, MediaStreamTrack>()
    const transceivers = connection.getTransceivers().filter(receives)
    for (const { mid, label } of theirLabels) {
      const track = transceivers.find((transceiver) => transceiver.mid === mid)?.receiver.track
      if (track) next.set(label, track)
    }
    // A section used again carries the same track under another label, so what ended goes first.
    for (const [label, track] of Array.from(heard)) {
      if (next.get(label) === track) continue
      heard.delete(label)
      trackHandler?.(label, null)
    }
    for (const [label, track] of next) {
      if (heard.has(label)) continue
      heard.set(label, track)
      trackHandler?.(label, track)
    }
  }

  async function offer() {
    if (stopped) return
    try {
      offering = true
      await connection.setLocalDescription()
      sendDescription()
    } catch {
      fail()
    } finally {
      offering = false
    }
  }

  async function receive({ type, sdp, labels }: AudioMessage) {
    const ready = !offering && (connection.signalingState === 'stable' || acceptingAnswer)
    if (type === 'offer' && !ready && !polite) return
    const screened = screenDescription(sdp)
    if (screened === null) {
      fail()
      return
    }
    try {
      acceptingAnswer = type === 'answer'
      await connection.setRemoteDescription({ type, sdp: screened })
      acceptingAnswer = false
      theirLabels = labels
      if (type === 'offer') {
        await connection.setLocalDescription()
        sendDescription()
      }
      if (!stopped) updateHeard()
    } catch {
      fail()
    }
  }

  connection.addEventListener('negotiationneeded', () => void offer())
  channel.addEventListener('message', ({ data }: MessageEvent<unknown>) => {
    if (stopped) return
    const message = mayReceive() ? parseMessage(data) : null
    if (message) void receive(message)
    else fail()
  })

  return {
    send(label, track) {
      if (gone() || track.kind !== 'audio') return
      const current = sending.get(label)
      if (!current && sending.size >= MAX_LABELS) return
      const transceiver =
        current ?? idle.pop() ?? connection.addTransceiver(track, { direction: 'sendonly' })
      sending.set(label, transceiver)
      transceiver.direction = 'sendonly'
      if (transceiver.sender.track !== track) {
        // Fails only once the connection is closed.
        void transceiver.sender.replaceTrack(track).catch(() => undefined)
      }
    },
    stop(label) {
      const transceiver = sending.get(label)
      if (!transceiver || gone()) return
      sending.delete(label)
      idle.push(transceiver)
      void transceiver.sender.replaceTrack(null).catch(() => undefined)
      transceiver.direction = 'inactive'
    },
    onTrack(handler) {
      trackHandler = handler
      for (const [label, track] of heard) handler(label, track)
    },
    connection: () => (stopped ? undefined : connection),
    stopAll() {
      stopped = true
      heard.clear()
    }
  }
}
