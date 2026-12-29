// Links for the tests: good ones, and what a website, a message or a program could send instead.
import { randomBytes } from 'node:crypto'

const part = (bytes) => randomBytes(bytes).toString('base64url')
export const makeLink = () => `emboss://join/1/${part(16)}#${part(32)}.${part(32)}`

export function hostileLinks() {
  const good = makeLink()
  const [front, back] = good.split('#')
  const [secret, key] = back.split('.')
  return [
    '', ' ', 'emboss:', 'emboss://', 'emboss://join', 'emboss://join/1/', front, `${front}#`, `${front}#${secret}`,
    `${front}#${secret}.`, `${front}#${secret}.${key}.${key}`, ` ${good}`, `${good} `, `${good}\n`, `\n${good}`,
    `${good}\0`, `${good}/`, `${good}=`, `${good}?a=1`, `${good}#x`, `"${good}"`, `${good}"`, `${good}" --background`,
    `${good} --remote-debugging-port=1`, `${good} --window`, `--window ${good}`, `--app=https://evil.example ${good}`,
    good.replace('emboss:', 'EMBOSS:'), good.replace('emboss:', 'openpencil:'), good.replace('emboss:', 'https:'),
    good.replace('emboss:', 'javascript:'), good.replace('join', 'JOIN'), good.replace('join', 'open'),
    good.replace('/1/', '/2/'), good.replace('/1/', '/01/'), good.replace('/1/', '/'), good.replace('join/', 'join//'),
    good.replace('join/', 'user:pw@join/'), good.replace('join/', 'join:80/'), good.replace('/1/', '/1/../'),
    good.replace('#', '%23'), good.replace('#', '?'), good.replace('#', '&'), good.replace('.', '+'),
    `emboss://join/1/${part(15)}#${back}`, `emboss://join/1/${part(17)}#${back}`, `${front}#${part(31)}.${key}`,
    `${front}#${part(33)}.${key}`, `${front}#${secret}.${part(31)}`, `${front}#${secret}.${part(33)}`,
    // Unused last bits that are not 0: a second spelling of the same bytes.
    `${front}#${secret}.${key.slice(0, 42)}B`, `emboss://join/1/${'A'.repeat(21)}B#${back}`,
    `${front}#${'%'.repeat(43)}.${key}`, `${front}#${'é'.repeat(43)}.${key}`, `${front}#${'Ａ'.repeat(43)}.${key}`,
    `${front}#${secret.slice(1)}\u202E.${key}`, `${front}#${secret.slice(1)}&.${key}`, `${front}#${secret.slice(1)}\\.${key}`,
    `${good}${good}`, 'A'.repeat(100_000), `${good}${'A'.repeat(100_000)}`
  ]
}
