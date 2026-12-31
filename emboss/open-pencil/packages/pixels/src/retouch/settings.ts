/** How one setting is checked, and its value when nothing is said. */
export interface Rule<V> {
  value: V
  allows(given: unknown): given is V
  /** What is allowed, for the error message. */
  text: string
}

export type Rules<T> = { [K in keyof T]: Rule<T[K]> }

/** A finite number between two limits. */
export const between = (value: number, min: number, max: number): Rule<number> => ({
  value,
  allows: (given): given is number => typeof given === 'number' && given >= min && given <= max,
  text: `a number from ${min} to ${max}`
})

/** A whole number between two limits. */
export const whole = (value: number, min: number, max: number): Rule<number> => ({
  value,
  allows: (given): given is number =>
    typeof given === 'number' && Number.isInteger(given) && given >= min && given <= max,
  text: `a whole number from ${min} to ${max}`
})

export const flag = (value: boolean): Rule<boolean> => ({
  value,
  allows: (given): given is boolean => typeof given === 'boolean',
  text: 'true or false'
})

export const oneOf = <V extends string>(value: V, options: readonly V[]): Rule<V> => ({
  value,
  allows: (given): given is V => options.some((option) => option === given),
  text: options.join(', ')
})

/** Settings are stored with the version they were made for; a newer one is refused. */
export const versionOne: Rule<1> = {
  value: 1,
  allows: (given): given is 1 => given === 1,
  text: '1'
}

/**
 * Whole settings from stored or partly given ones. What is missing gets its default; a value
 * that makes no sense is refused by name, before any memory is reserved.
 */
export function readSettings<T extends object>(rules: Rules<T>, given: unknown): T {
  if (given !== undefined && (typeof given !== 'object' || given === null)) {
    throw new RangeError('Settings must be an object')
  }
  const from: Partial<Record<keyof T, unknown>> = given ?? {}
  const out: Partial<T> = {}
  for (const name in rules) {
    if (!Object.hasOwn(rules, name)) continue
    const value = from[name]
    const rule = rules[name]
    if (value === undefined) out[name] = rule.value
    else if (rule.allows(value)) out[name] = value
    else throw new RangeError(`"${name}" must be ${rule.text}`)
  }
  return out as T
}
