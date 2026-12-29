import {
  defineAsyncComponent,
  shallowReadonly,
  shallowRef,
  watch,
  type AsyncComponentLoader,
  type Component,
  type Ref
} from 'vue'

import { BACKOFF, backoffDelay } from '@open-pencil/std/timing'

/** A few minutes altogether, as a lost connection or a restarting server may take. */
const MAX_TRIES = 12

/**
 * A component whose code loads when it is first shown. Loading that fails, as while the network or
 * the app's own server is away, is tried again before it counts as an error in the app.
 */
export function lazyComponent<T extends Component>(loader: AsyncComponentLoader<T>): T {
  return defineAsyncComponent({
    loader,
    onError(_error, retry, fail, tries) {
      if (tries < MAX_TRIES) setTimeout(retry, backoffDelay(tries - 1, BACKOFF.reconnect))
      else fail()
    }
  })
}

/**
 * Whether `needed` was ever true, for mounting a lazy dialog when it first opens and keeping it
 * from then on, so it can still show itself closing.
 */
export function onceNeeded(needed: () => boolean): Readonly<Ref<boolean>> {
  const wasNeeded = shallowRef(needed())
  const stop = watch(needed, (now) => {
    if (!now) return
    wasNeeded.value = true
    stop()
  })
  return shallowReadonly(wasNeeded)
}
