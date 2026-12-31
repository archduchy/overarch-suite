/** Reads Base64 into a buffer. */
const BASE64 = `local DIGITS = {}
for index = 1, 64 do
	DIGITS[string.byte("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", index)] = index - 1
end

local function fromBase64(lines)
	local size = 0
	for _, line in ipairs(lines) do
		size += #line // 4 * 3
	end
	local bytes, at = buffer.create(size + 4), 0
	for _, line in ipairs(lines) do
		for index = 1, #line, 4 do
			local a, b, c, d = string.byte(line, index, index + 3)
			local value = DIGITS[a] * 262144 + DIGITS[b] * 4096 + (DIGITS[c] or 0) * 64 + (DIGITS[d] or 0)
			buffer.writeu8(bytes, at, value // 65536)
			buffer.writeu8(bytes, at + 1, value // 256 % 256)
			buffer.writeu8(bytes, at + 2, value % 256)
			at += 3
		end
	end
	return bytes
end`

/** Unpacks a deflate stream (RFC 1951) of a known unpacked size. */
const INFLATE = `local LENGTH_BASE = { 3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258 }
local LENGTH_EXTRA = { 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0 }
local AWAY_BASE = { 1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577 }
local AWAY_EXTRA = { 0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13 }
local LENGTH_ORDER = { 16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15 }

-- A table from the next bits of the stream to a symbol and how many of the bits are its own.
local function codes(lengths, count)
	local longest = 0
	local counts = table.create(16, 0)
	for symbol = 1, count do
		local length = lengths[symbol]
		if length > 0 then
			counts[length] += 1
			longest = math.max(longest, length)
		end
	end
	local nextCode, code = {}, 0
	for length = 1, 15 do
		nextCode[length] = code
		code = (code + counts[length]) * 2
	end
	local size = bit32.lshift(1, longest)
	local found = table.create(size, 0)
	for symbol = 1, count do
		local length = lengths[symbol]
		if length > 0 then
			local value = nextCode[length]
			nextCode[length] = value + 1
			local turned = 0
			for _ = 1, length do
				turned = turned * 2 + value % 2
				value //= 2
			end
			local entry = (symbol - 1) * 16 + length
			for index = turned, size - 1, bit32.lshift(1, length) do
				found[index + 1] = entry
			end
		end
	end
	return { found = found, mask = size - 1 }
end

local function inflate(packed, size)
	local out, at = buffer.create(size), 0
	local from, held, waiting = 0, 0, 0
	local function need(bits)
		while waiting < bits do
			if from < buffer.len(packed) then
				held += buffer.readu8(packed, from) * 2 ^ waiting
			end
			from += 1
			waiting += 8
		end
	end
	local function take(bits)
		need(bits)
		local power = 2 ^ bits
		local value = held % power
		held = (held - value) / power
		waiting -= bits
		return value
	end
	local function symbolOf(tree)
		need(15)
		local entry = tree.found[bit32.band(held % 65536, tree.mask) + 1]
		take(entry % 16)
		return entry // 16
	end
	local function block(letters, distances)
		while true do
			local symbol = symbolOf(letters)
			if symbol < 256 then
				buffer.writeu8(out, at, symbol)
				at += 1
			elseif symbol == 256 then
				return
			else
				local length = LENGTH_BASE[symbol - 256] + take(LENGTH_EXTRA[symbol - 256])
				local code = symbolOf(distances) + 1
				local away = AWAY_BASE[code] + take(AWAY_EXTRA[code])
				if away >= length then
					buffer.copy(out, at, out, at - away, length)
					at += length
				else
					for _ = 1, length do
						buffer.writeu8(out, at, buffer.readu8(out, at - away))
						at += 1
					end
				end
			end
		end
	end
	local function plain()
		take(waiting % 8)
		local length = take(16)
		take(16)
		for _ = 1, length do
			buffer.writeu8(out, at, take(8))
			at += 1
		end
	end
	local function fixed()
		local letters = {}
		for symbol = 0, 287 do
			letters[symbol + 1] = if symbol < 144 then 8 elseif symbol < 256 then 9 elseif symbol < 280 then 7 else 8
		end
		block(codes(letters, 288), codes(table.create(30, 5), 30))
	end
	local function dynamic()
		local letters, distances, orders = take(5) + 257, take(5) + 1, take(4) + 4
		local lengths = table.create(19, 0)
		for index = 1, orders do
			lengths[LENGTH_ORDER[index] + 1] = take(3)
		end
		local tree = codes(lengths, 19)
		local all = {}
		while #all < letters + distances do
			local symbol = symbolOf(tree)
			local value, times = symbol, 1
			if symbol == 16 then
				value, times = all[#all], take(2) + 3
			elseif symbol == 17 then
				value, times = 0, take(3) + 3
			elseif symbol == 18 then
				value, times = 0, take(7) + 11
			end
			for _ = 1, times do
				table.insert(all, value)
			end
		end
		block(codes(all, letters), codes(table.move(all, letters + 1, letters + distances, 1, {}), distances))
	end
	local last = false
	while not last do
		last = take(1) == 1
		local kind = take(2)
		if kind == 0 then
			plain()
		elseif kind == 1 then
			fixed()
		else
			dynamic()
		end
	end
	return out
end`

/** Gives a picture's pixels: each row was kept as its difference to the row above. */
const PIXELS = `local function pixelsOf(picture)
	local stride = picture.width * 4
	local pixels = inflate(fromBase64(picture.data), stride * picture.height)
	for at = stride, stride * picture.height - 1 do
		buffer.writeu8(pixels, at, (buffer.readu8(pixels, at) + buffer.readu8(pixels, at - stride)) % 256)
	end
	return pixels
end`

export const DECODE = [BASE64, INFLATE, PIXELS].join('\n\n')
