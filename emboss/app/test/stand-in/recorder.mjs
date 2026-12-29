// A program that writes down what it was started with, and ends.
import { appendFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const { MOZ_DISABLE_SAFE_MODE_KEY } = process.env
const said = { args: process.argv.slice(2), looksAtKeys: !MOZ_DISABLE_SAFE_MODE_KEY }
appendFileSync(join(dirname(process.env.STAND_IN_FOR), 'starts'), `${JSON.stringify(said)}\n`)
