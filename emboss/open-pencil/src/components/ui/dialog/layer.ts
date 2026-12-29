import { tryOnScopeDispose, watchImmediate } from '@vueuse/core'
import { computed, ref, shallowRef, watch, type Ref } from 'vue'

/** The dialogs on screen, in the order they opened. */
const openDialogs = shallowRef<readonly symbol[]>([])

/**
 * Where a dialog lies among those on screen: `raised` over one that was already open, `covered`
 * while another lies over it. A dialog keeps how it was raised while it closes, so it does not
 * jump on its way out.
 */
export function useDialogLayer(open: Readonly<Ref<boolean>>) {
  const id = Symbol('dialog')
  const raised = ref(false)
  const place = computed(() => openDialogs.value.indexOf(id))
  const leave = () => {
    openDialogs.value = openDialogs.value.filter((other) => other !== id)
  }

  watchImmediate(
    open,
    (value) => {
      if (!value) return leave()
      if (place.value >= 0) return
      raised.value = openDialogs.value.length > 0
      openDialogs.value = [...openDialogs.value, id]
    },
    { flush: 'sync' }
  )
  // One dialog giving way to another: the first may leave after the second opened.
  watch(
    place,
    (index) => {
      if (index === 0) raised.value = false
    },
    { flush: 'post' }
  )
  tryOnScopeDispose(leave)

  const covered = computed(() => place.value >= 0 && place.value < openDialogs.value.length - 1)
  return { raised, covered }
}
