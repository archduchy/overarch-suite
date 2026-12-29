import { expect, test } from 'bun:test'

import { asDouble } from '@open-pencil/test-support/doubles'

import { attachLinkAudio } from '@/app/collab/hosting/links/audio'

const closedError = () => new DOMException('The peer connection is closed.', 'InvalidStateError')

/** A connection that refuses changes once closed, as a browser's does. */
class FakeConnection extends EventTarget {
  signalingState = 'stable'
  readonly directions: string[] = []

  close() {
    this.signalingState = 'closed'
  }

  addTransceiver(track: MediaStreamTrack) {
    if (this.signalingState === 'closed') throw closedError()
    const { directions } = this
    const refusesChange = () => this.signalingState === 'closed'
    return {
      sender: { track, replaceTrack: () => Promise.resolve() },
      set direction(next: string) {
        if (refusesChange()) throw closedError()
        directions.push(next)
      }
    }
  }
}

function startAudio() {
  const connection = new FakeConnection()
  let failures = 0
  const audio = attachLinkAudio({
    connection: asDouble<RTCPeerConnection>(connection),
    channel: asDouble<RTCDataChannel>(new EventTarget()),
    polite: true,
    onFailure: () => failures++
  })
  return { connection, audio, failures: () => failures }
}

const voice = () => asDouble<MediaStreamTrack>({ kind: 'audio' })

test('a voice stops being sent when it is stopped', () => {
  const { connection, audio } = startAudio()
  audio.send('ana', voice())
  audio.stop('ana')
  expect(connection.directions.at(-1)).toBe('inactive')
})

test('voices begin and end quietly on a connection that closed unnoticed', () => {
  const { connection, audio, failures } = startAudio()
  audio.send('ana', voice())
  connection.close()
  expect(() => {
    audio.stop('ana')
    audio.send('ana', voice())
    audio.send('ben', voice())
  }).not.toThrow()
  expect(failures()).toBe(0)
})
