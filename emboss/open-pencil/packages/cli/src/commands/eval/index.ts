import { defineCommand } from 'citty'

import { flushPendingLayout } from '@open-pencil/core/figma-api'
import { compileScript } from '@open-pencil/core/tools'
import { errorMessage } from '@open-pencil/std/errors'

import { isAppMode, requireFile, rpc } from '#cli/app/client'
import { appPageTargetRPCArgs, pageOptions } from '#cli/app/target'
import { printError, warn } from '#cli/format'
import { documentWriteOptions, editDocument, writeFigDocument } from '#cli/headless'
import { openHeadlessFigma } from '#cli/tool-data'

import { codeFile, pipedCode } from './code'

function printResult(value: unknown, json: boolean) {
  if (json || !process.stdout.isTTY) {
    console.log(JSON.stringify(value, null, 2))
  } else {
    console.log(value)
  }
}

function serializeResult(value: unknown): unknown {
  if (value === undefined || value === null) return value
  if (typeof value === 'object' && 'toJSON' in value && typeof value.toJSON === 'function') {
    return value.toJSON()
  }
  if (Array.isArray(value)) return value.map(serializeResult)
  return value
}

export default defineCommand({
  meta: { description: 'Execute JavaScript with Figma plugin API' },
  args: {
    file: {
      type: 'positional',
      description: 'Document file path (omit to connect to running app)',
      required: false
    },
    code: { type: 'string', alias: 'c', description: 'JavaScript code to execute' },
    script: {
      type: 'string',
      description: 'Read code from this UTF-8 file; the safe way for arrows, accents, and emoji'
    },
    stdin: {
      type: 'boolean',
      description:
        'Read code from stdin, as UTF-8. Windows PowerShell pipes arrows and accents as "?"; use --script there'
    },
    ...documentWriteOptions,
    ...pageOptions('current page'),
    json: { type: 'boolean', description: 'Output as JSON' },
    quiet: { type: 'boolean', alias: 'q', description: 'Suppress output' }
  },
  async run({ args }) {
    let code = args.code

    if (args.script) {
      code = await codeFile(args.script).catch((error) => {
        printError(`Could not read ${args.script}: ${errorMessage(error)}`)
        process.exit(1)
      })
    } else if (args.stdin) {
      const chunks: Buffer[] = []
      for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
      const piped = pipedCode(Buffer.concat(chunks))
      code = piped.code
      if (piped.hint) console.error(warn(piped.hint))
    }

    if (!code) {
      printError('Provide code via --code, --script, or --stdin')
      process.exit(1)
    }

    if (isAppMode(args.file)) {
      const result = await rpc('eval', { code, ...(await appPageTargetRPCArgs(args)) })
      if (!args.quiet && result !== undefined && result !== null) {
        printResult(result, !!args.json)
      }
      return
    }

    const file = requireFile(args.file)
    const { graph, figma } = await openHeadlessFigma(file, args)

    let result: unknown
    try {
      result = await editDocument(graph, () => compileScript(code)(figma))
    } catch (err) {
      printError(errorMessage(err))
      process.exit(1)
    }

    if (!args.quiet && result !== undefined) {
      printResult(serializeResult(result), !!args.json)
    }

    if (args.write || args.output) {
      const outPath = args.output ? args.output : file
      // A script's edits that nothing read yet are laid out before saving, as Figma saves them.
      flushPendingLayout(graph)
      await writeFigDocument(graph, outPath)
      if (!args.quiet) {
        console.error(`Written to ${outPath}`)
      }
    }
  }
})
