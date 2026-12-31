// What runs in the two pages that move Emboss's data from one kind of browser to another, which
// cannot read each other's files (`carry-over.mjs`). `readAll` runs in the old browser and gives
// everything kept for this address, a piece at a time; `writeAll` puts it into the new one. They
// are sent to the pages as text, so each uses only what is inside it.

/** `give(piece, files)` hands one piece on, with the binary parts its JSON points to by number. */
export async function readAll(give) {
  const CREDENTIALS = 'open-pencil-credentials'
  const VERSIONS = 'open-pencil-versions'
  const wait = (request) =>
    new Promise((done, fail) => {
      request.onsuccess = () => done(request.result)
      request.onerror = () => fail(request.error)
    })
  const isHandle = (value) => typeof FileSystemHandle !== 'undefined' && value instanceof FileSystemHandle

  function pack(value, files) {
    const file = (part) => files.push(part instanceof Blob ? part : new Blob([part])) - 1
    const go = (value) => {
      if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
      if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0) ? value : { t: 'number', v: Object.is(value, -0) ? '-0' : String(value) }
      if (value === undefined) return { t: 'undefined' }
      if (typeof value === 'bigint') return { t: 'bigint', v: String(value) }
      if (value instanceof Date) return { t: 'date', v: value.getTime() }
      if (value instanceof ArrayBuffer) return { t: 'buffer', f: file(value) }
      if (ArrayBuffer.isView(value)) return { t: 'view', k: value.constructor.name, f: file(value) }
      if (value instanceof Blob) {
        const isFile = value instanceof File
        return { t: 'blob', k: value.type, f: file(value), ...(isFile ? { n: value.name, m: value.lastModified } : {}) }
      }
      if (value instanceof Map) return { t: 'map', v: [...value].map(([key, item]) => [go(key), go(item)]) }
      if (value instanceof Set) return { t: 'set', v: [...value].map(go) }
      if (Array.isArray(value)) return value.map(go)
      // Leave to open a file belongs to the browser that got it; the person picks the file again.
      if (isHandle(value)) return null
      if (Object.prototype.toString.call(value) !== '[object Object]') throw new Error(`Cannot move a ${value.constructor?.name}`)
      return { t: 'object', v: Object.entries(value).map(([key, item]) => [key, go(item)]) }
    }
    return go(value)
  }

  /** The keys and tokens someone saved. They are locked with a key that cannot leave the browser. */
  async function giveCredentials(db) {
    const store = (name) => db.transaction(name).objectStore(name)
    const master = await wait(store('metadata').get('master-key'))
    for (const key of await wait(store('credentials').getAllKeys())) {
      const { iv, ciphertext } = await wait(store('credentials').get(key))
      const additionalData = new TextEncoder().encode(key)
      const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, master, ciphertext).catch(() => null)
      // The move says how many could not be read (`carry-over.mjs`).
      if (text) await give({ kind: 'credential', key }, [new Blob([text])])
      else locked++
    }
  }

  /**
   * Versions of a file opened with the browser's own picker are kept under an id that only the way
   * to that file leads to, which stays behind. Under an id like those of unsaved work Emboss finds
   * them again by the file's name and the document in it (`versions/lost.ts` in the editor).
   */
  function findable(database, store, value) {
    const isVersion = database === VERSIONS && store === 'versions' && typeof value?.documentId === 'string'
    if (!isVersion || !value.documentId.startsWith('browser-file:')) return value
    return { ...value, documentId: value.documentId.replace('browser-file:', 'recovery:') }
  }

  const settings = Object.entries(localStorage)
  await give({ kind: 'settings', settings }, [])
  let rows = 0
  let skipped = 0
  let locked = 0
  const databases = (await indexedDB.databases()).sort((a, b) => (a.name < b.name ? -1 : 1))
  for (const { name, version } of databases) {
    const db = await wait(indexedDB.open(name))
    const stores = [...db.objectStoreNames].map((store) => {
      const from = db.transaction(store).objectStore(store)
      const { keyPath, autoIncrement, indexNames } = from
      const indexes = [...indexNames].map((index) => {
        const { keyPath, unique, multiEntry } = from.index(index)
        return { name: index, keyPath, unique, multiEntry }
      })
      return { name: store, keyPath, autoIncrement, indexes }
    })
    await give({ kind: 'database', name, version, stores }, [])
    if (name === CREDENTIALS) await giveCredentials(db)
    else {
      for (const { name: store } of stores) {
        const from = () => db.transaction(store).objectStore(store)
        for (const key of await wait(from().getAllKeys())) {
          const value = await wait(from().get(key))
          // It only remembers the way to a file, which another browser may not take. Anything else
          // that names one, such as a recovery copy, comes without that way.
          if (isHandle(value) || (store === 'handles' && isHandle(value?.handle))) {
            skipped++
            continue
          }
          const files = []
          const piece = { kind: 'row', store, key: pack(key, files), value: pack(findable(name, store, value), files) }
          await give(piece, files)
          rows++
        }
      }
    }
    db.close()
  }
  await give({ kind: 'end', rows, settings: settings.length, skipped, locked }, [])
}

/** `take()` resolves to the next `{ piece, files }`. Resolves to what it wrote, counted afterwards. */
export async function writeAll(take) {
  const wait = (request) =>
    new Promise((done, fail) => {
      request.onsuccess = () => done(request.result)
      request.onerror = () => fail(request.error)
    })

  async function unpack(value, files) {
    const all = (items) => Promise.all(items.map(go))
    async function go(value) {
      if (Array.isArray(value)) return all(value)
      if (value === null || typeof value !== 'object') return value
      const { t, v, k, f } = value
      if (t === 'undefined') return undefined
      if (t === 'number') return Number(v)
      if (t === 'bigint') return BigInt(v)
      if (t === 'date') return new Date(v)
      if (t === 'buffer') return files[f].arrayBuffer()
      if (t === 'view') {
        const buffer = await files[f].arrayBuffer()
        return new { DataView, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array }[k](buffer)
      }
      if (t === 'blob') {
        // Read out first: what came with the piece may be gone once the next one is here.
        const part = await files[f].arrayBuffer()
        return value.n === undefined ? new Blob([part], { type: k }) : new File([part], value.n, { type: k, lastModified: value.m })
      }
      if (t === 'map') return new Map(await all(v))
      if (t === 'set') return new Set(await all(v))
      if (t === 'object') {
        const made = {}
        for (const [key, item] of v) Object.defineProperty(made, key, { value: await go(item), enumerable: true, configurable: true, writable: true })
        return made
      }
      throw new Error(`Unknown piece ${t}`)
    }
    return go(value)
  }

  const made = []
  let db = null
  let master = null
  const put = (store, value, key) => {
    const change = db.transaction(store, 'readwrite', { durability: 'strict' })
    const target = change.objectStore(store)
    if (target.keyPath === null) target.put(value, key)
    else target.put(value)
    return new Promise((done, fail) => {
      change.oncomplete = done
      change.onabort = () => fail(change.error)
    })
  }
  async function open({ name, version, stores }) {
    db?.close()
    const request = indexedDB.open(name, version)
    request.onupgradeneeded = () => {
      for (const { name: store, keyPath, autoIncrement, indexes } of stores) {
        const target = request.result.createObjectStore(store, { keyPath, autoIncrement })
        for (const { name: index, keyPath: path, unique, multiEntry } of indexes) target.createIndex(index, path, { unique, multiEntry })
      }
    }
    db = await wait(request)
    made.push(name)
  }
  async function keepCredential(key, text) {
    if (!master) {
      master = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
      await put('metadata', master, 'master-key')
    }
    const iv = crypto.getRandomValues(new Uint8Array(12)).buffer
    const additionalData = new TextEncoder().encode(key)
    await put('credentials', { iv, ciphertext: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, master, text) }, key)
  }

  for (;;) {
    const { piece, files } = await take()
    if (piece.kind === 'end') break
    if (piece.kind === 'settings') for (const [key, value] of piece.settings) localStorage.setItem(key, value)
    else if (piece.kind === 'database') await open(piece)
    else if (piece.kind === 'credential') await keepCredential(piece.key, await files[0].arrayBuffer())
    else await put(piece.store, await unpack(piece.value, files), await unpack(piece.key, files))
  }
  db?.close()
  // Counted from what is there now, not from what was asked for.
  let rows = 0
  for (const name of made) {
    if (name === 'open-pencil-credentials') continue
    const written = await wait(indexedDB.open(name))
    for (const store of written.objectStoreNames) rows += await wait(written.transaction(store).objectStore(store).count())
    written.close()
  }
  return { rows, settings: localStorage.length }
}

/** The page for one side; `secret` is what it shows with everything it sends. */
export function carryPage(side, secret, script) {
  const work =
    side === 'from'
      ? `const give = async (piece, files) => {
  const form = new FormData()
  form.append('piece', JSON.stringify(piece))
  for (const file of files) form.append('file', file)
  await ask('give', form, piece.kind)
}
await (${readAll})(give)`
      : `const take = async () => {
  const form = await (await ask('take')).formData()
  return { piece: JSON.parse(form.get('piece')), files: form.getAll('file') }
}
await ask('done', JSON.stringify(await (${writeAll})(take)))`
  return `<!doctype html><meta charset="utf-8"><title>Emboss</title>${script}<script type="module">
let pieces = 0
const ask = async (action, body, kind = '') => {
  // The number and kind are for the log, which says where a move stopped.
  const headers = { 'x-emboss-carry': ${JSON.stringify(secret)}, 'x-emboss-piece': (++pieces + ' ' + kind).trim() }
  const answer = await fetch('carry-' + action, { method: 'POST', headers, body })
  if (!answer.ok) throw new Error(action + ' was answered with ' + answer.status)
  return answer
}
try {
${work}
} catch (error) {
  await ask('failed', JSON.stringify({ error: String(error?.name + ': ' + error?.message).slice(0, 300) }))
}
</script>`
}
