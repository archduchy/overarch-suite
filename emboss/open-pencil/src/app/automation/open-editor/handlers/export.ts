import { fromUint8Array } from 'js-base64'

import type { ExportRequest } from '@open-pencil/core/io'

import type { AutomationTarget } from '@/app/automation/bridge/target'

import type { AppToolArgs, AppToolHandler } from './types'

/** Formats that write a spec's text and take nothing else. */
const SPEC_FORMATS: ReadonlySet<string> = new Set(['md', 'design-md', 'spec'])

function exported(
  { store, pageId }: AutomationTarget,
  { format, ids, whole_document }: AppToolArgs<'export_file'>
): ExportRequest['target'] {
  const missing = ids?.find((id) => !store.graph.getNode(id))
  if (missing !== undefined) throw new Error(`Node "${missing}" not found`)
  if (SPEC_FORMATS.has(format)) {
    const spec = ids?.length === 1 && !whole_document ? store.graph.getNode(ids[0]) : undefined
    if (spec?.type !== 'SPEC') {
      throw new Error(
        `${format} only writes a spec; pass the ID of one spec layer in ids, or choose another format`
      )
    }
  }
  if (whole_document) return { scope: 'document' }
  if (!ids?.length) return { scope: 'page', pageId }
  return ids.length === 1 ? { scope: 'node', nodeId: ids[0] } : { scope: 'selection', nodeIds: ids }
}

export const exportFile: AppToolHandler<'export_file'> = async (target, args) => {
  const file = await target.store.renderExportFile(exported(target, args), args.format, {
    scale: args.scale
  })
  const leftOut = file.warnings?.map(({ nodeId, message }) => ({ id: nodeId, message }))
  return {
    file_name: file.fileName,
    ...(file.text
      ? { text: new TextDecoder().decode(file.bytes) }
      : { base64: fromUint8Array(file.bytes) }),
    mimeType: file.mime,
    ...(leftOut?.length && { left_out: leftOut }),
    ...(file.uploads?.length && { uploads: file.uploads })
  }
}
