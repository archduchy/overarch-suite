import { deflateSync } from 'fflate'
import { fromUint8Array } from 'js-base64'

import type { RasterCodec, RGBAImage } from '#core/io/formats/raster'
import { resampled } from '#core/io/formats/raster/resample'
import { PICTURE_ATTRIBUTE } from '#core/io/formats/roblox/file/model'
import { quoted } from '#core/io/formats/roblox/luau/values'
import type { RobloxScreen } from '#core/io/formats/roblox/screen'

import { DECODE } from './decode'
import { TEST_ATTRIBUTE } from './test-screen'

/** The most pixels an `EditableImage` has on a side. */
export const LARGEST_EDITABLE = 1024
/** What a Roblox script holds is 200,000 characters. */
export const LONGEST_SCRIPT = 199_000

const EDGES = [LARGEST_EDITABLE, 768, 512, 384, 256, 192, 128, 96, 64, 48, 32]
/** Whole groups of four Base64 letters. */
const LINE = 4000

export interface ShownPicture {
  name: string
  width: number
  height: number
  /** The picture's size as it is uploaded, where the script's is smaller. */
  full: { width: number; height: number } | null
}

function shrunk(image: RGBAImage, edge: number): RGBAImage {
  const scale = Math.min(1, edge / Math.max(image.width, image.height))
  if (scale === 1) return image
  const size = {
    width: Math.max(1, Math.round(image.width * scale)),
    height: Math.max(1, Math.round(image.height * scale))
  }
  return resampled(image, { x: 0, y: 0, width: image.width, height: image.height }, size)
}

function packed({ width, data }: RGBAImage): string {
  const stride = width * 4
  const rows = Uint8Array.from(data, (value, at) =>
    at < stride ? value : value - data[at - stride]
  )
  return fromUint8Array(deflateSync(rows, { level: 9 }))
}

function pictureLuau(name: string, image: RGBAImage): string {
  const data = packed(image)
  const lines = Array.from(
    { length: Math.ceil(data.length / LINE) },
    (_, index) => `\t\t${quoted(data.slice(index * LINE, (index + 1) * LINE))},`
  )
  return [
    `\t{ name = ${quoted(name)}, width = ${image.width}, height = ${image.height}, data = {`,
    ...lines,
    '\t} },'
  ].join('\n')
}

const SHOWING = `local AssetService = game:GetService("AssetService")
local Players = game:GetService("Players")

local holders = { game:GetService("StarterGui") }
if game:GetService("RunService"):IsRunning() and Players.LocalPlayer then
	holders = { Players.LocalPlayer:FindFirstChildOfClass("PlayerGui") }
end
local labels = {}
for _, holder in ipairs(holders) do
	for _, screen in ipairs(holder:GetChildren()) do
		if screen:IsA("ScreenGui") and (screen:GetAttribute(TEST_ATTRIBUTE) == design or screen.Name == design) then
			for _, object in ipairs(screen:GetDescendants()) do
				local name = object:GetAttribute(PICTURE_ATTRIBUTE)
				if name and (object:IsA("ImageLabel") or object:IsA("ImageButton")) then
					labels[name] = labels[name] or {}
					table.insert(labels[name], object)
				end
			end
		end
	end
end

local shown, problems = 0, {}
for _, picture in ipairs(pictures) do
	local size = Vector2.new(picture.width, picture.height)
	local ok, problem = pcall(function()
		local image = AssetService:CreateEditableImage({ Size = size })
		if not image then
			error("Studio has no memory left for it", 0)
		end
		image:WritePixelsBuffer(Vector2.zero, size, pixelsOf(picture))
		for _, label in ipairs(labels[picture.name] or {}) do
			label.ImageContent = Content.fromObject(image)
			shown += 1
		end
	end)
	if not ok then
		table.insert(problems, picture.name .. ": " .. tostring(problem))
	elseif not labels[picture.name] then
		table.insert(problems, picture.name .. ": no object waits for it")
	end
end
local report = "Showed pictures in " .. shown .. " objects."
if #problems > 0 then
	report ..= " Not shown: " .. table.concat(problems, "; ") .. "."
end
print(report)
return report`
  .replace('TEST_ATTRIBUTE', quoted(TEST_ATTRIBUTE))
  .replace('PICTURE_ATTRIBUTE', quoted(PICTURE_ATTRIBUTE))

function scriptOf(screen: string, pictures: readonly string[]): string {
  return [
    '-- Shows the pictures of a screen from Emboss in Studio without uploading them.',
    '-- They last until the place is closed; a published game needs them uploaded.',
    `local design = ${quoted(screen)}`,
    'local pictures = {',
    ...pictures,
    '}',
    '',
    DECODE,
    '',
    SHOWING,
    ''
  ].join('\n')
}

/**
 * A script for Studio that draws the screen's pictures into `EditableImage`s, no longer than
 * `most` characters: the pictures are made smaller, all to one longest side, until they fit.
 */
export function picturesScript(
  { name, pictures }: Pick<RobloxScreen, 'name' | 'pictures'>,
  codec: RasterCodec,
  most = LONGEST_SCRIPT
): { script: string; pictures: ShownPicture[] } {
  const images = pictures.map((picture) => {
    const image = codec.decode(picture.bytes)
    if (!image) throw new Error(`The picture "${picture.name}" cannot be read back`)
    return { name: picture.name, image }
  })
  let longest = 0
  for (const { image } of images) longest = Math.max(longest, image.width, image.height)
  for (const edge of EDGES.filter(
    (each, index) => index === EDGES.length - 1 || each < longest * 2
  )) {
    const small = images.map((each) => ({ ...each, small: shrunk(each.image, edge) }))
    const script = scriptOf(
      name,
      small.map((each) => pictureLuau(each.name, each.small))
    )
    if (script.length > most) continue
    return {
      script,
      pictures: small.map(({ name: own, image, small: { width, height } }) => ({
        name: own,
        width,
        height,
        full: image.width === width ? null : { width: image.width, height: image.height }
      }))
    }
  }
  throw new Error(
    `${pictures.length} pictures do not fit into ${most} characters even at ${EDGES[EDGES.length - 1]} pixels. Ask for fewer of them at a time`
  )
}
