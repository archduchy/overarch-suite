/** More than any browser's description for one data connection and a call of a full board. */
const MAX_DESCRIPTION_LENGTH = 64 * 1024
const MAX_LINES = 1500
const MAX_CANDIDATES = 40
const MAX_AUDIO_SECTIONS = 32
/** Below these ports live other services, never a browser's own end of a connection. */
const FIRST_OPEN_PORT = 1024
const LAST_PORT = 65_535

const LINE_PATTERN = /^[a-z]=[\x20-\x7e]*$/
const FINGERPRINT_PATTERN = /^a=fingerprint:sha-256 (?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/
/** The name a browser gives an address it hides; it is looked up on the same network only. */
const HIDDEN_ADDRESS = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.local$/i
const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/
const IPV6_PATTERN = /^[0-9a-f]*:[0-9a-f:]+$/i

function isUsableIPv4(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (parts.some((part) => part > 255)) return false
  const [first, second] = parts
  // This device, "any address", link-local, and the ranges for groups and broadcast.
  return first !== 0 && first !== 127 && first < 224 && !(first === 169 && second === 254)
}

function isUsableAddress(address: string): boolean {
  if (HIDDEN_ADDRESS.test(address)) return true
  if (IPV4_PATTERN.test(address)) return isUsableIPv4(address)
  if (!IPV6_PATTERN.test(address)) return false
  // `::1`, `::`, and IPv4 written as IPv6 start with `::`; `ff` addresses are groups.
  return !address.startsWith('::') && !/^(?:0+:){5}/.test(address) && !/^ff/i.test(address)
}

function isUsableCandidate(line: string): boolean {
  // a=candidate:<foundation> <component> <transport> <priority> <address> <port> typ <type> …
  const [, , transport = '', , address = '', port = ''] = line.split(' ')
  if (transport.toLowerCase() !== 'udp' || !/^\d{1,5}$/.test(port)) return false
  return Number(port) >= FIRST_OPEN_PORT && Number(port) <= LAST_PORT && isUsableAddress(address)
}

/**
 * Reads an SDP that came from another person, before it goes to the browser. Candidates name the
 * addresses the browser will send packets to, so those that are host names, this device, groups,
 * or other services' ports are left out. Returns the description without them, or null when it is
 * no description of one data connection and audio.
 */
export function screenDescription(description: string): string | null {
  if (description.length > MAX_DESCRIPTION_LENGTH) return null
  const lines = description.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  if (lines.length > MAX_LINES || lines[0] !== 'v=0') return null

  const kept: string[] = []
  let candidates = 0
  let dataSections = 0
  let audioSections = 0
  let fingerprints = 0
  for (const line of lines) {
    if (!LINE_PATTERN.test(line)) return null
    if (line.startsWith('m=application ')) dataSections++
    else if (line.startsWith('m=audio ')) audioSections++
    else if (line.startsWith('m=')) return null
    else if (/^a=(?:remote-candidates|ice-lite)/i.test(line)) return null
    else if (/^a=fingerprint:/i.test(line)) {
      if (!FINGERPRINT_PATTERN.test(line)) return null
      fingerprints++
    } else if (/^a=candidate:/i.test(line)) {
      if (++candidates > MAX_CANDIDATES) return null
      if (!isUsableCandidate(line)) continue
    }
    kept.push(line)
  }
  if (dataSections !== 1 || audioSections > MAX_AUDIO_SECTIONS || fingerprints === 0) return null
  return `${kept.join('\r\n')}\r\n`
}
