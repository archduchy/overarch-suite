import { ref } from 'vue'

export const shortcutsDialogOpen = ref(false)

export function openShortcutsDialog(): void {
  shortcutsDialogOpen.value = true
}
