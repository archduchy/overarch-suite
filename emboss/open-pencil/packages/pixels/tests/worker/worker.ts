import { JournalLog } from '#pixels/journal/log'
import { serve } from '#pixels/worker/serve'

import { MemoryFile } from '../memory-file'

declare const self: Worker

// The journal's file lives as long as the worker, which is all a test needs.
const file = new MemoryFile()
serve(self, { openJournal: () => Promise.resolve(new JournalLog(file)) })
