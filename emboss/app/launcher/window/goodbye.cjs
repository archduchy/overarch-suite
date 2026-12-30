// What a page writes when it closes is lost at times: a large value waits in the page's process until the
// storage fetches it, and that process ends right after the goodbye. So the page says goodbye while it
// still lives, and is closed when its databases have written all of it.
'use strict'

/**
 * Runs in the page. A transaction over a whole database that may write starts when those before it are
 * done. What a goodbye writes after it has read something comes a turn later, hence more than one round.
 */
const GOODBYE = `(async () => {
  const ROUNDS = 3
  const answerOf = (request) => new Promise((done, failed) => {
    request.onsuccess = () => done(request.result)
    request.onerror = () => failed(request.error)
  })
  const nextTurn = () => new Promise((done) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => done(port1.close())
    port2.postMessage(0)
  })
  const written = async (name) => {
    const database = await answerOf(indexedDB.open(name))
    try {
      const stores = [...database.objectStoreNames]
      if (stores.length === 0) return
      const transaction = database.transaction(stores, 'readwrite')
      await new Promise((done) => {
        transaction.oncomplete = transaction.onabort = done
        transaction.objectStore(stores[0]).get(0)
      })
    } finally {
      database.close()
    }
  }
  dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false }))
  for (let round = 0; round < ROUNDS; round++) {
    await nextTurn()
    const databases = await indexedDB.databases()
    await Promise.allSettled(databases.map(({ name }) => written(name)))
  }
})()`

/**
 * Resolves to whether the page said goodbye and all it wrote is stored: such a page may go without
 * another word. Also when it is gone, fails or takes longer than `limit`, for closing must never hang.
 */
function sayGoodbye(page, limit) {
  return new Promise((done) => {
    const finish = (isSaid) => {
      clearTimeout(latest)
      page.off('render-process-gone', giveUp)
      done(isSaid)
    }
    const giveUp = () => finish(false)
    const latest = setTimeout(giveUp, limit)
    page.on('render-process-gone', giveUp)
    try {
      // The frame's own way: the page's would wait for a page that is still loading.
      page.mainFrame.executeJavaScript(GOODBYE).then(() => finish(true), giveUp)
    } catch {
      giveUp()
    }
  })
}

module.exports = { GOODBYE, sayGoodbye }
