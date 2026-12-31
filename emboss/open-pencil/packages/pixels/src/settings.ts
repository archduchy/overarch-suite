import { isRecord } from '@open-pencil/std/records'

import type { RGBColor } from './blend/paint'

/**
 * Settings are plain data that is kept in files, so they may come from anywhere. A table of rules
 * says what each one starts as and what it may be; `readSettings` turns any value into settings
 * that are safe to work with, or refuses it before memory is reserved.
 */
export interface NumberRule {
  start: number
  min: number
  max: number
  whole?: boolean
}
export interface FlagRule {
  start: boolean
}
export interface ChoiceRule {
  start: string
  choices: readonly string[]
}
export interface ColorRule {
  start: RGBColor
}
export type Rule = NumberRule | FlagRule | ChoiceRule | ColorRule
export type Rules = Readonly<Record<string, Rule>>

type ValueOf<R> = R extends { choices: readonly (infer C)[] }
  ? C
  : R extends FlagRule
    ? boolean
    : R extends ColorRule
      ? RGBColor
      : number

/** What a table of rules allows, with the version the settings were made for. */
export type SettingsOf<R extends Rules> = { version: 1 } & { [K in keyof R]: ValueOf<R[K]> }

const isByte = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255

function readValue(name: string, rule: Rule, value: unknown): unknown {
  if (value === undefined) return rule.start
  if ('choices' in rule) {
    if (typeof value === 'string' && rule.choices.includes(value)) return value
    throw new RangeError(`${name} must be one of ${rule.choices.join(', ')}`)
  }
  if ('min' in rule) {
    const { min, max, whole = false } = rule
    if (
      typeof value === 'number' &&
      value >= min &&
      value <= max &&
      (!whole || Number.isInteger(value))
    ) {
      return value
    }
    throw new RangeError(`${name} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}`)
  }
  if (typeof rule.start === 'boolean') {
    if (typeof value === 'boolean') return value
    throw new RangeError(`${name} must be on or off`)
  }
  if (Array.isArray(value) && value.length === 3 && value.every(isByte)) return [...value]
  throw new RangeError(`${name} must be three whole numbers from 0 to 255`)
}

/**
 * Checks settings and fills in what is missing. Refuses a later version and values out of bounds;
 * leaves out what it doesn't know.
 */
export function readSettings<const R extends Rules>(rules: R, value: unknown): SettingsOf<R> {
  if (!isRecord(value)) throw new RangeError('Settings must be an object')
  if (value.version !== undefined && value.version !== 1) {
    throw new RangeError('These settings were made by another version')
  }
  const out: Record<string, unknown> = { version: 1 }
  for (const [name, rule] of Object.entries(rules)) out[name] = readValue(name, rule, value[name])
  return out as SettingsOf<R>
}

/**
 * Settings for the same picture `factor` times as large: the named ones are distances and change
 * with it, as far as their rules allow.
 */
export function scaleSettings<R extends Rules, S extends SettingsOf<R>>(
  rules: R,
  settings: S,
  distances: readonly (keyof R & string)[],
  factor: number
): S {
  const values: Record<string, unknown> = { ...settings }
  for (const name of distances) {
    const rule = rules[name]
    const value = values[name]
    if (!('min' in rule) || typeof value !== 'number') continue
    const wanted = rule.whole ? Math.round(value * factor) : value * factor
    values[name] = Math.min(rule.max, Math.max(rule.min, wanted))
  }
  return values as S
}

/** Settings as a caller gives them: only what differs from the start values. */
export type Given<S> = Partial<S>
