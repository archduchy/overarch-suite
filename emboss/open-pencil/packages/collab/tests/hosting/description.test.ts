import { describe, expect, test } from 'bun:test'

import { screenDescription } from '#collab/hosting/description'

const FINGERPRINT = `a=fingerprint:sha-256 ${Array.from({ length: 32 }, () => 'AB').join(':')}`
const HIDDEN = '4f0c1d1e-8a2b-4c3d-9e4f-5a6b7c8d9e0f.local'

function sdp(...extra: string[]): string {
  return [
    'v=0',
    'o=- 46117 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    FINGERPRINT,
    ...extra,
    ''
  ].join('\r\n')
}
const candidate = (address: string, port = 50_000, transport = 'udp') =>
  `a=candidate:1 1 ${transport} 2113937151 ${address} ${port} typ host generation 0`

describe('screenDescription', () => {
  test('a browser’s description passes unchanged', () => {
    const description = sdp(
      candidate(HIDDEN),
      candidate('192.168.1.20'),
      candidate('203.0.113.9'),
      candidate('2001:db8::7'),
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'a=rtpmap:111 opus/48000/2'
    )
    expect(screenDescription(description)).toBe(description)
  })

  test('candidates that would send the browser elsewhere are left out', () => {
    for (const line of [
      candidate('printer.example.com'),
      candidate('evil.local'),
      candidate('127.0.0.1'),
      candidate('0.0.0.0'),
      candidate('169.254.169.254'),
      candidate('224.0.0.251'),
      candidate('255.255.255.255'),
      candidate('300.1.1.1'),
      candidate('::1'),
      candidate('::ffff:127.0.0.1'),
      candidate('0:0:0:0:0:0:0:1'),
      candidate('0000:0000:0000:0000:0000:ffff:7f00:0001'),
      candidate('ff02::fb'),
      candidate('192.168.1.1', 53),
      candidate('192.168.1.1', 70_000),
      candidate('192.168.1.1', 50_000, 'tcp'),
      'a=candidate:1'
    ]) {
      expect(screenDescription(sdp(line))).toBe(sdp())
    }
  })

  test('what is no description of data and audio is refused', () => {
    for (const text of [
      '',
      'v=0',
      'hello',
      sdp('m=video 9 UDP/TLS/RTP/SAVPF 96'),
      sdp('m=application 9 UDP/DTLS/SCTP webrtc-datachannel'),
      sdp('a=name:\u0007'),
      sdp('not a line'),
      sdp('a=fingerprint:sha-1 AB'),
      sdp().replace(`${FINGERPRINT}\r\n`, ''),
      sdp(...Array.from({ length: 41 }, () => candidate('192.0.2.1'))),
      sdp(`a=x:${'y'.repeat(70_000)}`)
    ]) {
      expect(screenDescription(text)).toBeNull()
    }
  })
})
