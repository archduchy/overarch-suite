import { useMessages } from '@open-pencil/vue/i18n'

import type { DocumentVersion } from '@/app/document/versions/types'
import { useDateFormat } from '@/app/i18n/date'

/** Names a version: an automatic one goes by when it was made, as Figma titles it, or by why. */
export function useVersionTitle(): (version: DocumentVersion) => string {
  const t = useMessages('panels/versions')
  const dates = useDateFormat()
  return (version) => {
    if (version.name !== null) return version.name
    if (version.reason === 'opened') return t.value.versionAsOpened
    if (version.reason === 'restore') return t.value.versionBeforeRestore
    return dates.timeOrDay(version.createdAt)
  }
}
