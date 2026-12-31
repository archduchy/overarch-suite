import * as v from 'valibot'

import { PROTOTYPE_SIZINGS } from '#core/prototype/device/place'
import { layoutFactor } from '#core/tools/schema'

import { defineAppTool } from './define'
import { nameSchema } from './schema'

const EXPORT_FORMATS = [
  'pptx',
  'lottie',
  'dotlottie',
  'drawio',
  'roblox',
  'md',
  'design-md',
  'spec'
] as const

export const present = defineAppTool({
  name: 'present',
  description:
    'Play the page’s prototype or present a deck in the Emboss window, move through it, and ' +
    'stop; or play a frame’s motion on the canvas. Every action answers what is on show. Links ' +
    'between screens are followed by the person clicking them; go_to shows any screen or slide. ' +
    'All actions but status, stop, and pause_motion need the app’s window: where a show_window ' +
    'tool is offered, call it first if the person wants to see it.',
  input: v.strictObject({
    action: v.picklist([
      'status',
      'start',
      'next',
      'previous',
      'go_to',
      'restart',
      'stop',
      'play_motion',
      'pause_motion'
    ]),
    id: v.optional(
      v.pipe(
        v.string(),
        v.description(
          'Screen or slide for start and go_to, frame for play_motion; start without one begins ' +
            'at the first flow or slide'
        )
      )
    ),
    hide_device: v.optional(
      v.pipe(v.boolean(), v.description('Prototype: without the device around it'))
    ),
    sizing: v.optional(v.pipe(v.picklist(PROTOTYPE_SIZINGS), v.description('Prototype size'))),
    time: v.optional(
      v.pipe(v.number(), v.minValue(0), v.description('pause_motion: seconds to stand at'))
    )
  })
})

const shownSchema = v.optional(v.boolean())

export const setView = defineAppTool({
  name: 'set_view',
  description:
    'Turn what the canvas shows on or off, as the View menu does; nothing in the document ' +
    'changes. Without changes it reads them. Zoom and position are set_viewport’s and ' +
    'zoom_to_fit’s.',
  input: v.strictObject({
    layout_guides: shownSchema,
    outlines: shownSchema,
    outline_hidden_layers: shownSchema,
    outline_bounds: shownSchema,
    pixel_preview: v.optional(v.picklist(['off', '1x', '2x'])),
    annotations: shownSchema,
    pixel_grid: shownSchema,
    size_labels: shownSchema,
    inspect: shownSchema,
    panels: shownSchema
  })
})

export const versionHistory = defineAppTool({
  name: 'version_history',
  description:
    'Work with the versions of this document kept on this computer: list them, save the ' +
    'document as a named one, rename or describe one, open a copy of one beside this document, or restore ' +
    'one. A restore first keeps the document as it is, so it can be undone from the history. ' +
    'Deleting versions is left to the person.',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    action: v.picklist(['list', 'save', 'rename', 'open_copy', 'restore']),
    version: v.optional(v.pipe(v.string(), v.description('Version ID from list'))),
    name: v.optional(
      v.pipe(nameSchema, v.description('For save and rename; open_copy can name its copy'))
    ),
    description: v.optional(v.pipe(v.string(), v.description('For save and rename')))
  })
})

export const board = defineAppTool({
  name: 'board',
  description:
    'See whether this document is shared as a live board and who is on it, open the Share ' +
    'panel or the Join question in the window, stop sharing, or leave someone’s board. ' +
    'Starting to share, giving out the link, letting guests in, and joining are the person’s ' +
    'to do in the window. show_share_panel and show_join need the app’s window: where a ' +
    'show_window tool is offered, call it first if the person wants to see it.',
  input: v.strictObject({
    action: v.picklist(['status', 'show_share_panel', 'show_join', 'stop_sharing', 'leave'])
  })
})

export const manageLibraries = defineAppTool({
  name: 'manage_libraries',
  description:
    'Choose which component libraries this document uses, look for newer versions of them, and ' +
    'take those updates; list_libraries gives the IDs. show_publish opens the Publish dialog, ' +
    'where the person publishes this document as a library. It needs the app’s window: where a ' +
    'show_window tool is offered, call it first if the person wants to see it.',
  execution: { kind: 'async', mutation: 'document' },
  input: v.strictObject({
    action: v.picklist(['status', 'enable', 'disable', 'check_updates', 'update', 'show_publish']),
    library: v.optional(
      v.pipe(v.string(), v.description('Library ID; update takes all of them without one'))
    )
  })
})

export const exportFile = defineAppTool({
  name: 'export_file',
  description:
    'Export layers, a page, or the document as PowerPoint (pptx), an animation (lottie, ' +
    'dotlottie), draw.io, or one screen for Roblox Studio (roblox: a zip with the screen, its ' +
    'pictures, and a Read me; give that frame’s ID in ids unless the page has one frame; uploads ' +
    'lists the pictures it needs uploaded and why, left_out what is not as in the design). md, design-md, and spec write one ' +
    'spec layer as Markdown, as DESIGN.md, or as a bundle, so they need its ID in ids. Text ' +
    'formats come back as text, the ' +
    'others as base64. export_image, export_svg, and export_pdf do the rest.',
  execution: { kind: 'async', mutation: 'none' },
  input: v.strictObject({
    format: v.picklist(EXPORT_FORMATS),
    ids: v.optional(v.pipe(v.array(v.string()), v.description('Layers; the page if omitted'))),
    whole_document: v.optional(v.boolean()),
    scale: v.optional(layoutFactor('For formats that draw pictures')),
    path: v.optional(
      v.pipe(
        v.string(),
        v.description('Write the file here, inside the allowed folders, instead of returning it')
      )
    )
  })
})

/** The tools the app carries out itself; it has a handler for each. */
export const APP_TOOLS = [
  present,
  setView,
  versionHistory,
  board,
  manageLibraries,
  exportFile
] as const
