import type { RobloxObjectMark } from '@open-pencil/scene-graph/plugin-data'

import { propertiesLuau, quoted } from '#core/io/formats/roblox/luau/values'

import type { ScreenChanges } from './changes'
import type { ModifierChange } from './look'

const pathLuau = (path: RobloxObjectMark['path']) =>
  `{ ${path.map(({ name, nth }) => `{ ${quoted(name)}, ${nth} }`).join(', ')} }`

function modifierLuau({ className, round, set, create, modifiers }: ModifierChange): string {
  const fields = [
    `class = ${quoted(className)}`,
    ...(round ? [`round = ${quoted(round)}`] : []),
    `set = ${propertiesLuau(set)}`,
    ...(create ? [`create = ${propertiesLuau(create)}`] : []),
    ...(modifiers.length > 0 ? [`modifiers = { ${modifiers.map(modifierLuau).join(', ')} }`] : [])
  ]
  return `{ ${fields.join(', ')} }`
}

const FINDING = `local function child(parent, name, nth)
	local turn = 0
	for _, object in ipairs(parent:GetChildren()) do
		if object.Name == name then
			turn += 1
			if turn == nth then
				return object
			end
		end
	end
	return nil
end

local function follow(from, path)
	for _, step in ipairs(path) do
		from = from and child(from, step[1], step[2])
	end
	return from
end

-- The screen by its place in the game, else the one that is selected, else the only one so named.
local function findScreen()
	local placed = follow(game, screenPath)
	if placed and placed ~= game and placed.ClassName == screenClass then
		return placed
	end
	for _, object in ipairs(game:GetService("Selection"):Get()) do
		if object.Name == screenName and object.ClassName == screenClass then
			return object
		end
	end
	local found = {}
	for _, service in ipairs({ "StarterGui", "ReplicatedStorage", "ServerStorage", "Workspace" }) do
		for _, object in ipairs(game:GetService(service):GetDescendants()) do
			if object.Name == screenName and object.ClassName == screenClass then
				table.insert(found, object)
			end
		end
	end
	if #found ~= 1 then
		error(#found .. " objects are called " .. screenName .. ". Select the right one and run this again.", 0)
	end
	return found[1]
end`

const CHANGING = `local function modifierOf(object, change)
	local first = nil
	for _, each in ipairs(object:GetChildren()) do
		if each.ClassName == change.class then
			local fits = true
			if change.round and (object:IsA("TextLabel") or object:IsA("TextButton") or object:IsA("TextBox")) then
				fits = (each.ApplyStrokeMode == Enum.ApplyStrokeMode.Border) == (change.round == "box")
			end
			if fits then
				local ok, on = pcall(function()
					return each.Enabled
				end)
				if not ok or on then
					return each
				end
				first = first or each
			end
		end
	end
	return first
end

local function apply(object, set, modifiers)
	for name, value in pairs(set) do
		object[name] = value
	end
	for _, change in ipairs(modifiers or {}) do
		local modifier = modifierOf(object, change)
		if modifier then
			apply(modifier, change.set, change.modifiers)
		elseif change.create then
			modifier = Instance.new(change.class)
			apply(modifier, change.create, change.modifiers)
			modifier.Parent = object
		end
	end
end`

const RUNNING = `local screen = findScreen()
local history = game:GetService("ChangeHistoryService")
local recording = history:TryBeginRecording("Emboss look", "Look from Emboss")
local changed, missing = 0, {}
local ok, problem = pcall(function()
	for _, change in ipairs(changes) do
		local object = follow(screen, change.path)
		if object and object.ClassName == change.class then
			apply(object, change.set, change.modifiers)
			changed += 1
		else
			local names = {}
			for _, step in ipairs(change.path) do
				table.insert(names, step[1])
			end
			table.insert(missing, table.concat(names, "/"))
		end
	end
end)
if recording then
	local result = if ok then Enum.FinishRecordingOperation.Commit else Enum.FinishRecordingOperation.Cancel
	history:FinishRecording(recording, result)
end
if not ok then
	error(problem, 0)
end
local report = "Changed " .. changed .. " objects of " .. screen:GetFullName() .. "."
if #missing > 0 then
	report ..= " Not there any more: " .. table.concat(missing, ", ") .. "."
end
print(report)
return report`

/** A script for Studio that puts the changed look onto the screen's own objects, by their place. */
export function changesScript({ screen, changes }: ScreenChanges): string {
  const name = screen.path.at(-1)?.name
  if (!name)
    throw new Error(
      'The screen was read from a file that holds only a Frame, so a script cannot find it in a game. Write a model file instead.'
    )
  const lines = changes.map(({ path, className, set, modifiers }) => {
    const looks =
      modifiers.length > 0 ? `, modifiers = { ${modifiers.map(modifierLuau).join(', ')} }` : ''
    return `	{ path = ${pathLuau(path)}, class = ${quoted(className)}, set = ${propertiesLuau(set)}${looks} },`
  })
  return [
    '-- Puts the look from Emboss onto a screen that is already in this place.',
    '-- It changes only the properties listed here: no names, no scripts, and it saves nothing.',
    `local screenPath = ${pathLuau(screen.path)}`,
    `local screenName = ${quoted(name)}`,
    `local screenClass = ${quoted(screen.className)}`,
    'local changes = {',
    ...lines,
    '}',
    '',
    FINDING,
    '',
    CHANGING,
    '',
    RUNNING,
    ''
  ].join('\n')
}
