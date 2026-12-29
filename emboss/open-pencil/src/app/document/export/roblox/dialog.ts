import { ref } from 'vue'

/** Whether File → Export for Roblox… is showing its dialog. */
export const robloxExportOpen = ref(false)

export function showRobloxExport(): void {
  robloxExportOpen.value = true
}
