import type { RobloxItem } from '#core/io/formats/roblox/file/values'

import { propertiesLuau, quoted } from './values'

/** An object's place under another: the name at each step, and which of those so called it is. */
export type RobloxSteps = readonly { name: string; nth: number }[]

export const stepsLuau = (steps: RobloxSteps) =>
  steps.length === 0
    ? '{}'
    : `{ ${steps.map(({ name, nth }) => `{ ${quoted(name)}, ${nth} }`).join(', ')} }`

export const nameOf = ({ properties, className }: RobloxItem) =>
  Object.hasOwn(properties, 'Name') && properties.Name.type === 'string'
    ? properties.Name.value
    : className

/** The step from an object to each it holds, in their order. */
export function childSteps(children: readonly RobloxItem[]) {
  const counts = new Map<string, number>()
  return children.map((child) => {
    const name = nameOf(child)
    const nth = (counts.get(name) ?? 0) + 1
    counts.set(name, nth)
    return { name, nth }
  })
}

/**
 * Objects as rows of a Luau table, each after the one that holds it: the row of its holder or 0,
 * its class, its properties, and its attributes.
 */
export function rowsLuau(items: readonly RobloxItem[]): string[] {
  const rows: string[] = []
  const add = (item: RobloxItem, holder: number) => {
    const attributes = Object.entries(item.attributes ?? {}).map(
      ([name, value]) => `[${quoted(name)}] = ${quoted(value)}`
    )
    rows.push(
      `\t{ ${holder}, ${quoted(item.className)}, ${propertiesLuau(item.properties)}` +
        `${attributes.length > 0 ? `, { ${attributes.join(', ')} }` : ''} },`
    )
    const own = rows.length
    for (const child of item.children) add(child, own)
  }
  for (const item of items) add(item, 0)
  return rows
}

/** Finds the object at `steps` under another, or nil. */
export const FOLLOW = `local function follow(from, steps)
	for _, step in ipairs(steps) do
		local turn, found = 0, nil
		for _, object in ipairs(from:GetChildren()) do
			if object.Name == step[1] then
				turn += 1
				if turn == step[2] then
					found = object
					break
				end
			end
		end
		if not found then
			return nil
		end
		from = found
	end
	return from
end`

/**
 * Makes objects from rows under `holder`, and gives the names of properties this version of Roblox
 * does not take.
 */
export const BUILD = `local function build(rows, holder)
	local made, refused = {}, {}
	for index, row in ipairs(rows) do
		local object = Instance.new(row[2])
		for name, value in pairs(row[3]) do
			local ok = pcall(function()
				object[name] = value
			end)
			if not ok then
				refused[row[2] .. "." .. name] = true
			end
		end
		for name, value in pairs(row[4] or {}) do
			object:SetAttribute(name, value)
		end
		made[index] = object
	end
	for index, row in ipairs(rows) do
		made[index].Parent = made[row[1]] or holder
	end
	local names = {}
	for name in pairs(refused) do
		table.insert(names, name)
	end
	table.sort(names)
	return made, names
end`
