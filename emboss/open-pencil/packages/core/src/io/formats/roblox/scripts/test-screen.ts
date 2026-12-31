import { screenItem } from '#core/io/formats/roblox/file/model'
import { bool, int, text } from '#core/io/formats/roblox/file/values'
import { BUILD, rowsLuau } from '#core/io/formats/roblox/luau/tree'
import { quoted } from '#core/io/formats/roblox/luau/values'
import type { RobloxScreen } from '#core/io/formats/roblox/screen'

/** The attribute a test screen is found by, holding the design's name. */
export const TEST_ATTRIBUTE = 'EmbossTest'

/** In front of the game's own screens. */
const IN_FRONT = 1000

const RUNNING = `if game:GetService("RunService"):IsRunning() then
	error("Stop the playtest first: a screen made while it runs is gone afterwards.", 0)
end
local gui = game:GetService("StarterGui")
local history = game:GetService("ChangeHistoryService")
local recording = history:TryBeginRecording("Emboss test screen", "Test screen from Emboss")
local made, refused
local ok, problem = pcall(function()
	made, refused = build(objects, nil)
	if motion then
		local mover = Instance.new("LocalScript")
		mover.Name = "EmbossMotion"
		mover.Source = motion
		mover.Parent = made[1]
	end
	for _, object in ipairs(gui:GetChildren()) do
		if object:IsA("ScreenGui") and object:GetAttribute("EmbossTest") == design then
			object.Parent = nil
		end
	end
	made[1].Parent = gui
end)
if recording then
	local result = if ok then Enum.FinishRecordingOperation.Commit else Enum.FinishRecordingOperation.Cancel
	history:FinishRecording(recording, result)
end
if not ok then
	error(problem, 0)
end
local report = "Made " .. made[1]:GetFullName() .. " with " .. #made .. " objects in " .. game.Name .. "."
if #refused > 0 then
	report ..= " This Studio does not take: " .. table.concat(refused, ", ") .. "."
end
print(report)
return report`

/** Lua's long string round `value`, whatever it holds. */
function longString(value: string): string {
  let level = 1
  while (value.includes(`]${'='.repeat(level)}]`)) level++
  const marks = '='.repeat(level)
  return `[${marks}[\n${value}]${marks}]`
}

/** A script for Studio that makes the screen in StarterGui, in place of the one it made before. */
export function testScreenScript(
  screen: RobloxScreen,
  {
    motion = null,
    pictureIds
  }: { motion?: string | null; pictureIds?: ReadonlyMap<string, string> }
): string {
  const gui = screenItem(screen.root, { pictureIds })
  gui.attributes = { [TEST_ATTRIBUTE]: screen.name }
  Object.assign(gui.properties, {
    Name: text(`Emboss test ${screen.name}`),
    DisplayOrder: int(IN_FRONT),
    Enabled: bool(true)
  })
  return [
    '-- Makes a test screen from Emboss in StarterGui, in place of the one it made before.',
    '-- It changes nothing else, and it saves, publishes, and uploads nothing.',
    `local design = ${quoted(screen.name)}`,
    'local objects = {',
    ...rowsLuau([gui]),
    '}',
    `local motion = ${motion === null ? 'nil' : longString(motion)}`,
    '',
    BUILD,
    '',
    RUNNING,
    ''
  ].join('\n')
}
