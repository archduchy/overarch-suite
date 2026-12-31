import { numberText } from '#core/io/formats/roblox/file/xml'
import {
  BUILD,
  FOLLOW,
  rowsLuau,
  stepsLuau,
  type RobloxSteps
} from '#core/io/formats/roblox/luau/tree'
import { propertiesLuau } from '#core/io/formats/roblox/luau/values'

import type { AddedObject, ChangedObject } from './differences'
import { easingLuau, type RobloxEasing } from './easing'
import type { ButtonState } from './states'

/** A button with the objects each of its states changes. */
export interface ScriptedButton {
  steps: RobloxSteps
  duration: number
  easing: RobloxEasing
  states: Partial<Record<ButtonState, ChangedObject[]>>
  added: AddedObject[]
}

export interface ScriptedMovement {
  rows: string[]
  duration: number
  autoplay: boolean
  loop: boolean
}

/** The names of `Enum.GuiState` for a button's looks. */
const GUI_STATES: Readonly<Record<ButtonState, string>> = {
  hover: 'Hover',
  pressed: 'Press',
  locked: 'NonInteractable'
}

function partsLuau({ states }: ScriptedButton): string[] {
  const parts = new Map<
    string,
    { rest: ChangedObject['rest']; looks: Partial<Record<ButtonState, ChangedObject['state']>> }
  >()
  for (const [state, changes] of Object.entries(states) as [ButtonState, ChangedObject[]][])
    for (const change of changes) {
      const steps = stepsLuau(change.steps)
      const part = parts.get(steps) ?? { rest: {}, looks: {} }
      part.rest = { ...change.rest, ...part.rest }
      part.looks[state] = { ...part.looks[state], ...change.state }
      parts.set(steps, part)
    }
  return [...parts].map(([steps, { rest, looks }]) => {
    const written = (Object.entries(looks) as [ButtonState, ChangedObject['state']][]).map(
      ([state, set]) => `${GUI_STATES[state]} = ${propertiesLuau(set)}`
    )
    return `\t\t\t{ steps = ${steps}, Idle = ${propertiesLuau(rest)}, ${written.join(', ')} },`
  })
}

function buttonLuau(button: ScriptedButton): string {
  const { steps, duration, easing, added, states } = button
  const time = `TweenInfo.new(${numberText(duration)}, ${easingLuau(easing)})`
  const named = Object.keys(states) as ButtonState[]
  return [
    '\t{',
    `\t\tsteps = ${stepsLuau(steps)},`,
    `\t\ttime = ${time},`,
    `\t\tstates = { ${named.map((state) => `${GUI_STATES[state]} = true`).join(', ')} },`,
    ...(added.length > 0
      ? [
          '\t\tadded = {',
          ...added.flatMap(({ holder, item }) => [
            `\t\t\t{ steps = ${stepsLuau(holder)}, rows = {`,
            ...rowsLuau([item]).map((row) => `\t\t\t${row}`),
            '\t\t\t} },'
          ]),
          '\t\t},'
        ]
      : []),
    '\t\tparts = {',
    ...partsLuau(button),
    '\t\t},',
    '\t},'
  ].join('\n')
}

/** Transparencies a movement fades, so that a button's look changes what is faded, not the fade. */
const FADES = `local fades = {}

local function showFade(fade)
	fade.object[fade.name] = 1 - (1 - fade.rest) * fade.share
end

-- Leads the value under a fade to a new one, or says that nothing fades this property.
local function tweenFaded(object, name, info, value)
	local fade = fades[object] and fades[object][name]
	if not fade then
		return false
	end
	if not fade.value then
		fade.value = Instance.new("NumberValue")
		fade.value.Value = fade.rest
		fade.value.Changed:Connect(function(rest)
			fade.rest = rest
			showFade(fade)
		end)
	end
	TweenService:Create(fade.value, info, { Value = value }):Play()
	return true
end`

const BUTTONS = `local TWEENED = { number = true, UDim = true, UDim2 = true, Vector2 = true, Color3 = true, Rect = true }

-- The look is there at once without a TweenInfo.
local function show(button, state, info)
	for _, part in ipairs(button.parts) do
		local goal = {}
		for name, rest in pairs(part.Idle) do
			local look = part[state]
			local value = rest
			if look and look[name] ~= nil then
				value = look[name]
			end
			if info and TWEENED[typeof(value)] and name ~= "ZIndex" and name ~= "LayoutOrder" then
				if not tweenFaded(part.object, name, info, value) then
					goal[name] = value
				end
			else
				part.object[name] = value
			end
		end
		if next(goal) then
			TweenService:Create(part.object, info, goal):Play()
		end
	end
end

for _, button in ipairs(buttons) do
	local object = follow(screen, button.steps)
	for _, extra in ipairs(button.added or {}) do
		local holder = object and follow(screen, extra.steps)
		if holder then
			build(extra.rows, holder)
		end
	end
	local parts = {}
	for _, part in ipairs(button.parts) do
		part.object = object and follow(screen, part.steps)
		if part.object then
			table.insert(parts, part)
		end
	end
	button.parts = parts
	if not object then
		warn("Emboss: a button is not in " .. screen.Name .. " any more: " .. button.steps[#button.steps][1])
		continue
	end
	object.Active = true
	local selected = false
	local function update(info)
		local state = object.GuiState.Name
		if state == "Idle" and selected then
			state = "Hover"
		end
		if state == "Press" and not button.states.Press then
			state = "Hover"
		end
		show(button, state, info)
	end
	object:GetPropertyChangedSignal("GuiState"):Connect(function()
		update(button.time)
	end)
	object.SelectionGained:Connect(function()
		selected = true
		update(button.time)
	end)
	object.SelectionLost:Connect(function()
		selected = false
		update(button.time)
	end)
	update(nil)
end`

const MOVEMENTS = `local FADED = {
	Frame = { "BackgroundTransparency" },
	ScrollingFrame = { "BackgroundTransparency", "ScrollBarImageTransparency" },
	TextLabel = { "BackgroundTransparency", "TextTransparency" },
	TextButton = { "BackgroundTransparency", "TextTransparency" },
	ImageLabel = { "BackgroundTransparency", "ImageTransparency" },
	ImageButton = { "BackgroundTransparency", "ImageTransparency" },
	CanvasGroup = { "GroupTransparency" },
	UIStroke = { "Transparency" },
	UIShadow = { "Transparency" },
}

-- Every transparency under an object, as it is before the movement.
local function transparencies(object, list)
	for _, name in ipairs(FADED[object.ClassName] or {}) do
		fades[object] = fades[object] or {}
		fades[object][name] = fades[object][name] or { object = object, name = name, rest = object[name], share = 1 }
		table.insert(list, fades[object][name])
	end
	if not object:IsA("CanvasGroup") then
		for _, child in ipairs(object:GetChildren()) do
			transparencies(child, list)
		end
	end
	return list
end

local moving = {}
for _, row in ipairs(movements) do
	local object = follow(screen, row.steps)
	if object then
		row.object = object
		row.position, row.rotation, row.size = object.Position, object.Rotation, object.Size
		if row.scale then
			row.scaler = object:FindFirstChildOfClass("UIScale")
			if not row.scaler then
				row.scaler = Instance.new("UIScale")
				row.scaler.Parent = object
			end
			row.own = row.scaler.Scale
		end
		if row.show then
			row.faded = transparencies(object, {})
		end
		table.insert(moving, row)
	else
		warn("Emboss: a moving object is not in " .. screen.Name .. " any more: " .. row.steps[#row.steps][1])
	end
end

-- A key is a moment, a value, and the easing that leads to it; without one the value jumps.
local function valueAt(keys, moment)
	local from = keys[1]
	for index = 2, #keys do
		local to = keys[index]
		if moment < to[1] then
			if moment <= from[1] or not to[3] then
				return from[2]
			end
			local share = TweenService:GetValue((moment - from[1]) / (to[1] - from[1]), to[3], to[4])
			if typeof(from[2]) == "Color3" then
				return from[2]:Lerp(to[2], share)
			end
			return from[2] + (to[2] - from[2]) * share
		end
		from = to
	end
	return from[2]
end

local function place(row, moment)
	local object = row.object
	local position = row.position
	if row.pixel then
		local x = if row.x then valueAt(row.x, moment) else 0
		local y = if row.y then valueAt(row.y, moment) else 0
		position += UDim2.new(x * row.pixel[1], x * row.pixel[2], y * row.pixel[3], y * row.pixel[4])
	end
	if row.scale then
		local scale = valueAt(row.scale, moment)
		row.scaler.Scale = row.own * scale
		-- Roblox scales about the anchor; the design scales about the middle.
		local x = (0.5 - object.AnchorPoint.X) * row.own * (1 - scale)
		local y = (0.5 - object.AnchorPoint.Y) * row.own * (1 - scale)
		position += UDim2.new(row.size.X.Scale * x, row.size.X.Offset * x, row.size.Y.Scale * y, row.size.Y.Offset * y)
	end
	if row.pixel or row.scale then
		object.Position = position
	end
	if row.turn then
		object.Rotation = row.rotation + valueAt(row.turn, moment)
	end
	if row.color then
		object[if object:IsA("TextLabel") then "TextColor3" else "BackgroundColor3"] = valueAt(row.color, moment)
	end
	if row.show then
		local share = valueAt(row.show, moment)
		for _, fade in ipairs(row.faded) do
			fade.share = share
			showFade(fade)
		end
	end
end

local running = nil
local function stop()
	if running then
		running:Disconnect()
		running = nil
	end
end

local function play()
	stop()
	local moment = 0
	local function step(passed)
		moment += passed
		if moment >= DURATION then
			if LOOP then
				moment %= DURATION
			else
				moment = DURATION
				stop()
			end
		end
		for _, row in ipairs(moving) do
			place(row, moment)
		end
	end
	running = RunService.RenderStepped:Connect(step)
	step(0)
end`

const AUTOPLAY = `screen:GetPropertyChangedSignal("Enabled"):Connect(function()
	if screen.Enabled then
		play()
	else
		stop()
	end
end)
if screen.Enabled then
	play()
end`

const ON_ASKING = `-- Set the attribute PlayMotion of the screen to true to play it.
screen:GetAttributeChangedSignal("PlayMotion"):Connect(function()
	if screen:GetAttribute("PlayMotion") then
		screen:SetAttribute("PlayMotion", false)
		play()
	end
end)`

/** A LocalScript for the ScreenGui with its buttons' looks and its movements. */
export function motionScript(
  buttons: readonly ScriptedButton[],
  movement: ScriptedMovement | null
): string {
  return [
    '-- Button looks and movements from Emboss. Put this into a LocalScript inside the ScreenGui.',
    '-- A button is locked while its Interactable is false.',
    'local TweenService = game:GetService("TweenService")',
    ...(movement ? ['local RunService = game:GetService("RunService")'] : []),
    'local screen = script.Parent',
    '',
    FOLLOW,
    '',
    FADES,
    ...(buttons.length > 0
      ? [
          ...(buttons.some(({ added }) => added.length > 0) ? ['', BUILD] : []),
          '',
          'local buttons = {',
          ...buttons.map(buttonLuau),
          '}',
          '',
          BUTTONS
        ]
      : []),
    ...(movement
      ? [
          '',
          `local DURATION, LOOP = ${numberText(movement.duration)}, ${movement.loop}`,
          'local movements = {',
          ...movement.rows,
          '}',
          '',
          MOVEMENTS,
          '',
          movement.autoplay ? AUTOPLAY : ON_ASKING
        ]
      : []),
    ''
  ].join('\n')
}
