// Emboss's own window talks to Emboss's server alone. Before each request to one of its ports it says
// hello, and only a server that proves to hold the secret gets the request, signed for that one time.
// The window's pass and its page's token stay here. The answer has to be signed as well, so that nobody
// else can step in after the hello. The server's side of it is in `lib/guard.mjs`.
'use strict'
const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto')
const http = require('node:http')

const { note } = require('./notes.cjs')

const HEADER = 'x-emboss-proof'
const APP_ROUTE = '/__openpencil/app/'
const PASS_COOKIE = 'emboss-window'
/** Tells our server that the page had put its token here. */
const TOKEN_LEFT_OUT = 'Bearer left-out'
/** How long the server may take to answer; until then the request waits. */
const HELLO_MS = 30_000
/** A hello whose connection broke off is said again after this, within the same time. */
const AGAIN_MS = 100
const MOST_LETTERS = 2000
/** With this on a request, the runtime passes over what it has kept and puts the new answer in its place. */
const ANEW = { 'Cache-Control': 'no-cache' }

const sign = (key, ...parts) => createHmac('sha256', key).update(parts.join('\n')).digest('hex')

function isSame(given, expected) {
  const [one, other] = [Buffer.from(String(given)), Buffer.from(expected)]
  return one.length === other.length && timingSafeEqual(one, other)
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms))

/** One hello: the run of our server on `port`, or null and what went wrong. */
function helloOnce(key, host, port, most) {
  const nonce = randomBytes(16).toString('hex')
  return new Promise((done) => {
    const request = http.get({ host, port, path: `${APP_ROUTE}hello?n=${nonce}`, agent: false }, (response) => {
      let text = ''
      const read = () => {
        try {
          const { run, seal } = JSON.parse(text)
          const isOurs = /^[0-9a-f]{32}$/.test(run) && isSame(seal, sign(key, 'hello', port, nonce, run))
          done({ run: isOurs ? run : null, isOther: !isOurs })
        } catch {
          done({ run: null, isOther: true })
        }
      }
      response.setEncoding('utf8').on('error', (error) => done({ run: null, broke: error.code })).on('end', read)
      response.on('data', (more) => {
        text += more
        if (text.length <= MOST_LETTERS) return
        done({ run: null, isOther: true })
        request.destroy()
      })
    })
    let broke = 'no answer'
    const latest = setTimeout(() => request.destroy(), most)
    request.on('error', (error) => (broke = error.code)).on('close', () => {
      clearTimeout(latest)
      done({ run: null, broke })
    })
  })
}

/**
 * The run of our server on `port`; null when nobody is there or it is not ours. Windows now and then refuses
 * a single connection although the server is there (EADDRINUSE); whatever waits for the hello must not be
 * lost by that. ECONNREFUSED is different: nobody listens there.
 */
async function hello(key, host, port) {
  const latest = Date.now() + HELLO_MS
  for (;;) {
    const answer = await helloOnce(key, host, port, latest - Date.now())
    if (answer.run || answer.isOther || answer.broke === 'ECONNREFUSED') return answer
    if (Date.now() + AGAIN_MS >= latest) return answer
    await pause(AGAIN_MS)
  }
}

/** The address as it is sent: without its origin and what is behind a #. */
const pathOf = (address, origin) => address.slice(origin.length).split('#', 1)[0] || '/'

/** The headers of a request without what is secret in them, whatever case their names have. */
function withoutSecrets(headers) {
  const kept = {}
  for (const [name, value] of Object.entries(headers)) {
    const which = name.toLowerCase()
    if (which === HEADER) continue
    if (which === 'authorization') kept[name] = TOKEN_LEFT_OUT
    else if (which === 'cookie') {
      const others = value.split(';').map((one) => one.trim()).filter((one) => !one.startsWith(`${PASS_COOKIE}=`))
      if (others.length > 0) kept[name] = others.join('; ')
    } else kept[name] = value
  }
  return kept
}

/**
 * In place of a kept file that is not used: the same address once more. The page notices nothing of it, so
 * that a part it loads in the middle of work arrives as well. Nothing of the refused answer is in it.
 */
const askAnew = (address) => ({
  statusLine: 'HTTP/1.1 307 Temporary Redirect',
  responseHeaders: { Location: [address], 'Cache-Control': ['no-store'] }
})

function guardRequests({ webRequest, cookies }, { origin, key, mcpPort }) {
  // A server from before this has no such proof, and wants the pass.
  if (!key) return Promise.resolve()
  const { hostname, port: appPort } = new URL(origin)
  const ports = [Number(appPort), mcpPort].filter(Boolean)
  const urls = ports.flatMap((port) => ['http', 'ws'].map((kind) => `${kind}://${hostname}:${port}/*`))
  /** What was asked and has no answer yet, by the runtime's number for it. */
  const open = new Map()
  /**
   * The addresses whose kept file was refused, until the server's own answer has taken its place. Not the
   * numbers of the requests: a worker's file gets another one on its way back.
   */
  const anew = new Set()
  /** One hello at a time for each port, however many requests wait for it. */
  const greeting = new Map()
  const told = new Set()

  function greet(port) {
    if (!greeting.has(port)) {
      greeting.set(port, hello(key, hostname, port).then((answer) => {
        greeting.delete(port)
        if (answer.run) told.delete(port)
        else if (answer.isOther && !told.has(port)) {
          told.add(port)
          note(`another program answers on port ${port}; it is sent nothing`)
        } else if (answer.broke && answer.broke !== 'ECONNREFUSED') note(`no hello from port ${port}: ${answer.broke}`)
        return answer.run
      }))
    }
    return greeting.get(port)
  }

  webRequest.onBeforeSendHeaders({ urls }, (details, answer) => {
    const { origin: its, port } = new URL(details.url)
    void greet(Number(port)).then((run) => {
      if (!run) return answer({ cancel: true })
      const nonce = randomBytes(16).toString('hex')
      const path = pathOf(details.url, its)
      const address = its + path
      const isAnew = anew.has(address)
      const isFixed = !isAnew && details.method === 'GET' && path.startsWith('/assets/')
      open.set(details.id, { port, nonce, path, address, isFixed })
      const mac = sign(key, 'ask', port, run, nonce, details.method, path)
      const headers = { ...withoutSecrets(details.requestHeaders), ...(isAnew ? ANEW : {}) }
      answer({ requestHeaders: { ...headers, [HEADER]: `${run}.${nonce}.${mac}` } })
    })
  })

  webRequest.onHeadersReceived({ urls }, (details, answer) => {
    const asked = open.get(details.id)
    open.delete(details.id)
    // Nothing was sent: the answer is one that was kept, and was looked at when it came.
    if (!asked) return answer({})
    const name = Object.keys(details.responseHeaders ?? {}).find((one) => one.toLowerCase() === HEADER)
    const [nonce, mac] = String(name ? details.responseHeaders[name][0] : '').split('.')
    // A file that never changes may be a kept one too, with the proof it came with.
    const isIts = nonce === asked.nonce || asked.isFixed
    if (isIts && isSame(mac, sign(key, 'answer', asked.port, nonce, asked.path))) {
      // One that was kept says nothing of what lies there now.
      if (nonce === asked.nonce) anew.delete(asked.address)
      return answer({})
    }
    // Kept by a version from before the proof, or for another key, or damaged. The server is still there with
    // the same file. Its answer has to be signed for the new question; a third one is not asked.
    if (asked.isFixed) {
      anew.add(asked.address)
      return answer(askAnew(asked.address))
    }
    note(`an answer on port ${asked.port} was not from Emboss; it was not used`)
    answer({ cancel: true })
  })
  const forget = ({ id }) => open.delete(id)
  webRequest.onErrorOccurred({ urls }, forget)
  webRequest.onCompleted({ urls }, forget)

  // A pass that an older window left behind.
  return cookies.remove(`${origin}${APP_ROUTE}`, PASS_COOKIE).catch(note)
}

module.exports = { guardRequests }
