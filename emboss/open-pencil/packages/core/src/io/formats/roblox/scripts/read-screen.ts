import { quoted } from '#core/io/formats/roblox/luau/values'

/** The properties a design is made from, by the class that brings them. */
const PROPERTIES: Readonly<Record<string, readonly string[]>> = {
  ScreenGui: ['Enabled', 'IgnoreGuiInset', 'ScreenInsets', 'ZIndexBehavior'],
  GuiObject: [
    'AnchorPoint',
    'AutomaticSize',
    'BackgroundColor3',
    'BackgroundTransparency',
    'BorderColor3',
    'BorderSizePixel',
    'ClipsDescendants',
    'LayoutOrder',
    'Position',
    'Rotation',
    'Size',
    'SizeConstraint',
    'Visible',
    'ZIndex'
  ],
  TextLabel: [],
  TextButton: [],
  TextBox: ['PlaceholderColor3', 'PlaceholderText'],
  ImageLabel: [],
  ImageButton: [],
  CanvasGroup: ['GroupTransparency'],
  ScrollingFrame: ['AutomaticCanvasSize', 'CanvasPosition', 'CanvasSize', 'ScrollingDirection'],
  UIAspectRatioConstraint: ['AspectRatio', 'AspectType', 'DominantAxis'],
  UICorner: [
    'CornerRadius',
    'TopLeftRadius',
    'TopRightRadius',
    'BottomLeftRadius',
    'BottomRightRadius'
  ],
  UIFlexItem: ['FlexMode', 'GrowRatio', 'ShrinkRatio'],
  UIGradient: [
    'Color',
    'Enabled',
    'Offset',
    'Rotation',
    'Scale',
    'TileMode',
    'Transparency',
    'Type'
  ],
  UIGridLayout: ['CellPadding', 'CellSize', 'FillDirectionMaxCells', 'StartCorner'],
  UIGridStyleLayout: ['FillDirection', 'HorizontalAlignment', 'SortOrder', 'VerticalAlignment'],
  UIListLayout: ['HorizontalFlex', 'ItemLineAlignment', 'Padding', 'VerticalFlex', 'Wraps'],
  UIPadding: ['PaddingBottom', 'PaddingLeft', 'PaddingRight', 'PaddingTop'],
  UIScale: ['Scale'],
  UISizeConstraint: ['MaxSize', 'MinSize'],
  UIStroke: [
    'ApplyStrokeMode',
    'BorderStrokePosition',
    'Color',
    'Enabled',
    'LineJoinMode',
    'StrokeSizingMode',
    'Thickness',
    'Transparency'
  ],
  UITextSizeConstraint: ['MaxTextSize', 'MinTextSize']
}

const TEXT = [
  'FontFace',
  'LineHeight',
  'RichText',
  'Text',
  'TextColor3',
  'TextScaled',
  'TextSize',
  'TextStrokeColor3',
  'TextStrokeTransparency',
  'TextTransparency',
  'TextTruncate',
  'TextWrapped',
  'TextXAlignment',
  'TextYAlignment'
]
const IMAGE = ['ImageContent', 'ImageTransparency']

function propertiesOf(className: string): readonly string[] {
  if (className.startsWith('Text')) return [...PROPERTIES[className], ...TEXT]
  return className.startsWith('Image') ? IMAGE : PROPERTIES[className]
}

const READING = `local function finite(...)
	for _, number in ipairs({ ... }) do
		if number ~= number or math.abs(number) == math.huge then
			return nil
		end
	end
	return { ... }
end

local function written(value)
	local kind = typeof(value)
	if kind == "string" then
		return { type = "string", value = value }
	elseif kind == "boolean" then
		return { type = "bool", value = value }
	elseif kind == "number" then
		return finite(value) and { type = "float", value = value }
	elseif kind == "EnumItem" then
		return { type = "token", value = value.Value }
	elseif kind == "Vector2" then
		local numbers = finite(value.X, value.Y)
		return numbers and { type = "Vector2", value = numbers }
	elseif kind == "UDim" then
		return { type = "UDim", value = { value.Scale, value.Offset } }
	elseif kind == "UDim2" then
		return { type = "UDim2", value = { value.X.Scale, value.X.Offset, value.Y.Scale, value.Y.Offset } }
	elseif kind == "Color3" then
		return { type = "Color3", value = { value.R, value.G, value.B } }
	elseif kind == "ColorSequence" then
		local stops = {}
		for _, stop in ipairs(value.Keypoints) do
			table.insert(stops, { stop.Time, stop.Value.R, stop.Value.G, stop.Value.B })
		end
		return { type = "ColorSequence", value = stops }
	elseif kind == "NumberSequence" then
		local stops = {}
		for _, stop in ipairs(value.Keypoints) do
			table.insert(stops, { stop.Time, stop.Value })
		end
		return { type = "NumberSequence", value = stops }
	elseif kind == "Font" then
		local italic = value.Style == Enum.FontStyle.Italic
		return { type = "Font", value = { asset = value.Family, weight = value.Weight.Value, italic = italic } }
	elseif kind == "Content" then
		return value.Uri and { type = "Content", value = value.Uri }
	end
	return nil
end

-- A property an older Studio does not have is left out.
local function propertiesOf(object)
	local properties = {}
	for class, names in pairs(PROPERTIES) do
		if object:IsA(class) then
			for _, name in ipairs(names) do
				local ok, value = pcall(function()
					return object[name]
				end)
				properties[name] = ok and written(value) or nil
			end
		end
	end
	return properties
end`

const FINDING = `local function pathOf(object)
	local names = {}
	while object and object ~= game do
		table.insert(names, 1, object.Name)
		object = object.Parent
	end
	return names
end

local services = { "StarterGui", "ReplicatedStorage", "ServerStorage", "Workspace" }
local Players = game:GetService("Players")
local places = {}
if game:GetService("RunService"):IsRunning() and Players.LocalPlayer then
	table.insert(places, Players.LocalPlayer:FindFirstChildOfClass("PlayerGui"))
end
for _, service in ipairs(services) do
	table.insert(places, game:GetService(service))
end
local found, names = {}, {}
for _, place in ipairs(places) do
	for _, object in ipairs(place:GetDescendants()) do
		if object:IsA("ScreenGui") then
			local path = table.concat(pathOf(object), "/")
			table.insert(names, path)
			if not wanted or object.Name == wanted or path == wanted then
				table.insert(found, object)
			end
		end
	end
	if #found > 0 then
		break
	end
end
if #found ~= 1 then
	error(#found .. " screens fit. Say which one to read. There are: " .. table.concat(names, ", "), 0)
end
local screen = found[1]
-- A screen Studio does not draw, such as one in storage, has no places on it.
local drawn = screen.AbsoluteSize.X > 0

local function read(object)
	local children = {}
	for _, child in ipairs(object:GetChildren()) do
		table.insert(children, read(child))
	end
	local entry = { name = object.Name, class = object.ClassName, properties = propertiesOf(object) }
	if next(entry.properties) == nil then
		entry.properties = nil
	end
	if #children > 0 then
		entry.children = children
	end
	if drawn and object:IsA("GuiObject") then
		local place = object.AbsolutePosition - screen.AbsolutePosition
		entry.x, entry.y = place.X, place.Y
		entry.width, entry.height = object.AbsoluteSize.X, object.AbsoluteSize.Y
	end
	return entry
end

local entry = read(screen)
return game:GetService("HttpService"):JSONEncode({
	name = entry.name,
	class = entry.class,
	path = pathOf(screen),
	width = if drawn then screen.AbsoluteSize.X else nil,
	height = if drawn then screen.AbsoluteSize.Y else nil,
	properties = entry.properties,
	objects = entry.children or {},
})`

/** A script for Studio that gives a screen of the open game as the JSON `readListedScreen` reads. */
export function readScreenScript(screen: string | undefined): string {
  const classes = Object.keys(PROPERTIES).map(
    (name) => `\t${name} = { ${propertiesOf(name).map(quoted).join(', ')} },`
  )
  return [
    '-- Gives a ScreenGui of this place as text for import_roblox_screen. It changes nothing.',
    `local wanted = ${screen === undefined ? 'nil' : quoted(screen)}`,
    'local PROPERTIES = {',
    ...classes,
    '}',
    '',
    READING,
    '',
    FINDING,
    ''
  ].join('\n')
}
