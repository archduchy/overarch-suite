// A program that writes down what it was started with, and ends.
import { note } from './note.mjs'

const { MOZ_DISABLE_SAFE_MODE_KEY } = process.env
note({ args: process.argv.slice(2), looksAtKeys: !MOZ_DISABLE_SAFE_MODE_KEY })
