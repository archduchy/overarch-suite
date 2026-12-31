import * as v from 'valibot'

import { errorMessage } from '@open-pencil/std/errors'

import { localAppHeaders, onWaiting } from '@/app/automation/mcp/local-app'
import { openServedFile } from '@/app/shell/menu/files'
import { toast } from '@/app/shell/ui'

/** Where the local app's launcher hands over the files it was started with. */
const FILES_PATH = '/__openpencil/app/files'
const givenSchema = v.object({ files: v.array(v.string()) })

/** The paths that wait. Taking them removes them from the launcher, for this window alone. */
async function takeGivenFiles(fetcher: typeof fetch): Promise<string[]> {
  try {
    const response = await fetcher(FILES_PATH, {
      method: 'POST',
      headers: localAppHeaders(),
      body: '{}'
    })
    return response.ok ? v.parse(givenSchema, await response.json()).files : []
  } catch (error) {
    console.warn('[Given files] The launcher could not be asked for files:', error)
    return []
  }
}

/** Opens each file that waits in a tab, saying of one that cannot be opened why. */
export async function openGivenFiles(
  open: (path: string) => Promise<unknown> = openServedFile,
  fetcher: typeof fetch = fetch
): Promise<void> {
  for (const path of await takeGivenFiles(fetcher)) {
    try {
      await open(path)
    } catch (error) {
      console.error('[Given files]', error)
      toast.error(errorMessage(error))
    }
  }
}

/** Opens the files this window was opened with, then each one given later; returns what stops it. */
export function followGivenFiles(): () => void {
  void openGivenFiles()
  return onWaiting('given-files', () => void openGivenFiles())
}
